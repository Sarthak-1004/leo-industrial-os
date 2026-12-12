"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormError, inputClass } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { captureFromText, captureFromVoice } from "@/lib/capture/actions";

const MAX_SECONDS = 120;

export function PasteCapture({ labels }: { labels: Messages["capture"] }) {
  const [state, action, pending] = useActionState(captureFromText, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <label className="flex flex-col gap-xs">
        <span className="text-label-md text-text-muted">{labels.paste}</span>
        <textarea name="text" rows={5} maxLength={6000} required className={inputClass} placeholder="Bhai 10 MT caustic soda joie che, Friday sudhi rate moklo – Patel Chemicals" />
        <span className="text-label-md text-text-muted">{labels.pasteHint}</span>
      </label>
      <FormError message={state.error} />
      <div><Button type="submit" variant="primary" icon="auto_awesome" disabled={pending}>{pending ? "…" : labels.make}</Button></div>
    </form>
  );
}

/** VOICE-01 in the PWA: record up to 2 minutes, upload, transcribe, draft. Audio is not kept. */
export function VoiceCapture({ labels, enabled, autoStart }: { labels: Messages["capture"]; enabled: boolean; autoStart: boolean }) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stop = () => {
    recorder.current?.stop();
    if (timer.current) clearInterval(timer.current);
    setRecording(false);
  };

  const start = async () => {
    setError(undefined);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const fd = new FormData();
        fd.set("audio", new Blob(chunks.current, { type: rec.mimeType || "audio/webm" }), "voice.webm");
        startTransition(async () => {
          const result = await captureFromVoice({}, fd);
          if (result.error) setError(result.error);
        });
      };
      rec.start();
      recorder.current = rec;
      setSeconds(0);
      setRecording(true);
      timer.current = setInterval(() => setSeconds((s) => {
        if (s + 1 >= MAX_SECONDS) stop();
        return s + 1;
      }), 1000);
    } catch {
      setError(labels.micDenied);
    }
  };


  if (!enabled) return <p className="text-body-sm text-text-muted">{labels.voiceOff}</p>;
  return (
    <div className="flex flex-col gap-sm">
      {recording ? (
        <Button variant="primary" icon="stop_circle" onClick={stop}>{labels.stop} · {fill(labels.recording, { seconds })}</Button>
      ) : (
        <Button icon="mic" variant={autoStart ? "primary" : "secondary"} onClick={start} disabled={pending} className={autoStart ? "min-h-14 text-title-md" : ""}>{pending ? "…" : labels.record}</Button>
      )}
      <FormError message={error} />
    </div>
  );
}
