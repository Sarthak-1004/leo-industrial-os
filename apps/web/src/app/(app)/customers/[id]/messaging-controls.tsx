"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import type { FormState } from "@/lib/auth/actions";
import { cancelMessage, createStatementLink, emailStatement, setRemindersPaused, type ShareState } from "@/lib/messaging/actions";

/** Creates a statement link (COL-08) and offers copy / WhatsApp share. */
export function ShareStatement({ customerId, phone, labels }: {
  customerId: string;
  phone: string | null;
  labels: { share: string; info: string; copy: string; copied: string; whatsapp: string };
}) {
  const [state, action, pending] = useActionState(createStatementLink, {} as ShareState);
  const [copied, setCopied] = useState(false);
  if (state.url) {
    return (
      <div role="status" className="flex w-full flex-col gap-sm rounded-md border border-info bg-info-tint p-md text-info-text">
        <p className="text-label-md">{labels.info}</p>
        <code className="break-all rounded-sm bg-surface px-sm py-xs font-mono text-mono-sm text-on-surface">{state.url}</code>
        <div className="flex flex-wrap gap-sm">
          <Button icon="content_copy" onClick={async () => { await navigator.clipboard.writeText(state.url!); setCopied(true); }}>
            {copied ? labels.copied : labels.copy}
          </Button>
          <a
            href={`https://wa.me/${phone ?? ""}?text=${encodeURIComponent(state.url)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg text-on-surface hover:bg-surface-subtle"
          >
            {labels.whatsapp}
          </a>
        </div>
      </div>
    );
  }
  return (
    <form action={action}>
      <input type="hidden" name="customerId" value={customerId} />
      <Button type="submit" icon="ios_share" disabled={pending}>{labels.share}</Button>
      <FormError message={state.error} />
    </form>
  );
}

export function PauseReminders({ customerId, paused, labels }: { customerId: string; paused: boolean; labels: { pause: string; resume: string } }) {
  const [state, action, pending] = useActionState(setRemindersPaused, {} as FormState);
  return (
    <form action={action} className="inline-flex flex-col gap-xs">
      <input type="hidden" name="customerId" value={customerId} />
      <input type="hidden" name="paused" value={paused ? "false" : "true"} />
      <Button type="submit" variant="ghost" icon={paused ? "play_circle" : "pause_circle"} disabled={pending}>
        {paused ? labels.resume : labels.pause}
      </Button>
      <FormError message={state.error} />
    </form>
  );
}

export function CancelMessageButton({ customerId, messageId, label }: { customerId: string; messageId: string; label: string }) {
  const [state, action, pending] = useActionState(cancelMessage, {} as FormState);
  if (state.ok) return null;
  return (
    <form action={action}>
      <input type="hidden" name="customerId" value={customerId} />
      <input type="hidden" name="messageId" value={messageId} />
      <button type="submit" disabled={pending} className="text-label-md text-text-muted hover:text-danger-text hover:underline">{label}</button>
    </form>
  );
}

/** NOT-03: email the statement (with a fresh view-and-pay link) to the customer's email contact. */
export function EmailStatement({ customerId, label }: { customerId: string; label: string }) {
  const [state, action, pending] = useActionState(emailStatement, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-xs">
      <input type="hidden" name="customerId" value={customerId} />
      <Button type="submit" icon="mail" disabled={pending || state.ok}>{label}</Button>
      {state.ok && state.message && <p role="status" className="max-w-xs text-label-md text-success-text">{state.message}</p>}
      <FormError message={state.error} />
    </form>
  );
}
