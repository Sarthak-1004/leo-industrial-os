"use client";

import { useRef, useState, useTransition } from "react";
import { readBusinessCard } from "@/lib/ai/card-actions";
import { Button } from "./button";

/** Phone photos are several MB: send a 1600 px JPEG instead (well under the server-action limit, still sharp). */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ?? file;
  } catch {
    return file;
  }
}

/** CRM-08: photograph a business card; empty form fields are filled for the person to check and save. */
export function CardScan({ labels }: { labels: { scan: string; reading: string; filled: string } }) {
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-col gap-xs">
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          const form = e.currentTarget.closest("form");
          e.currentTarget.value = "";
          if (!file || !form) return;
          start(async () => {
            const data = new FormData();
            data.set("card", await shrink(file), "card.jpg");
            const result = await readBusinessCard(data);
            if (!result.ok) return setMessage({ ok: false, text: result.error });
            for (const [name, value] of Object.entries(result.fields)) {
              const el = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
              if (el && "value" in el && !el.value.trim()) el.value = value;
            }
            setMessage({ ok: true, text: labels.filled });
          });
        }}
      />
      <div>
        <Button icon="badge" disabled={pending} onClick={() => input.current?.click()}>{pending ? labels.reading : labels.scan}</Button>
      </div>
      {message && <p role={message.ok ? "status" : "alert"} className={`text-label-md ${message.ok ? "text-success-text" : "text-danger-text"}`}>{message.text}</p>}
    </div>
  );
}
