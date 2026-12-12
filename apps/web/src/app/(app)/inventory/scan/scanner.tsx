"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { lookupCode } from "@/lib/intelligence/actions";

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (options?: { formats?: string[] }) => Detector;

/** Camera barcode scan with the browser's BarcodeDetector; typing the code always works too. */
export function Scanner({ labels }: { labels: Messages["scan"] }) {
  const [state, action, pending] = useActionState(lookupCode, {} as FormState);
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const stream = useRef<MediaStream | null>(null);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setRunning(false);
  };

  const start = async () => {
    const Ctor = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (!Ctor) return setProblem(labels.unsupported);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    } catch {
      return setProblem(labels.denied);
    }
    setProblem(null);
    setRunning(true);
    const v = video.current!;
    v.srcObject = stream.current;
    await v.play();
    const detector = new Ctor({ formats: ["ean_13", "ean_8", "code_128", "code_39", "qr_code", "upc_a", "upc_e", "itf"] });
    const tick = async () => {
      if (!stream.current) return;
      const found = await detector.detect(v).catch(() => []);
      if (found[0]?.rawValue && code.current && form.current) {
        code.current.value = found[0].rawValue.slice(0, 64);
        stop();
        form.current.requestSubmit();
        return;
      }
      requestAnimationFrame(() => void tick());
    };
    void tick();
  };

  useEffect(() => () => stream.current?.getTracks().forEach((t) => t.stop()), []);

  return (
    <div className="flex flex-col gap-md">
      <div className="overflow-hidden rounded-card border border-border bg-black">
        <video ref={video} muted playsInline className={`aspect-video w-full object-cover ${running ? "" : "hidden"}`} />
      </div>
      <div>{running ? <Button icon="videocam_off" onClick={stop}>{labels.stop}</Button> : <Button variant="primary" icon="barcode_scanner" onClick={() => void start()}>{labels.start}</Button>}</div>
      {problem && <p className="text-label-md text-warning-text">{problem}</p>}
      <form ref={form} action={action} className="flex flex-wrap items-end gap-sm">
        <Field label={labels.manual} name="code" maxLength={64} required className="min-w-56 flex-1">
          <input ref={code} name="code" maxLength={64} required autoComplete="off" className="min-h-11 w-full rounded-md border border-border-strong bg-surface px-md py-sm font-mono text-body-md" />
        </Field>
        <Button type="submit" disabled={pending}>{labels.find}</Button>
      </form>
      <FormError message={state.error} />
    </div>
  );
}
