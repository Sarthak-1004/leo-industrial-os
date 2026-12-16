"use client";

import { useActionState, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import { draftMessage, type DraftState } from "@/lib/ai/draft-actions";
import type { DraftKind } from "@/lib/ai/drafter";

/**
 * AI-04 / ENQ-08: drafts a follow-up or payment reminder into an editable box. The person edits it
 * and sends it themselves (copy, or open WhatsApp with the text filled in); Leo never sends it.
 */
export function DraftComposer({ kind, id, label, labels }: { kind: DraftKind; id: string; label: string; labels: Messages["drafts"] }) {
  const [state, action, pending] = useActionState(draftMessage, {} as DraftState);
  const box = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const current = () => box.current?.value ?? state.text ?? "";
  const phone = (state.phone ?? "").replace(/\D/g, "");
  const waNumber = phone.length === 10 ? `91${phone}` : phone;

  return (
    <form action={action} className="flex w-full flex-col gap-sm">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      {state.text !== undefined && state.ok ? (
        <div className="flex flex-col gap-sm rounded-md border border-border bg-surface p-md">
          <label className="flex flex-col gap-xs">
            <span className="text-label-md text-text-muted">{state.ai ? labels.aiNote : labels.templateNote}</span>
            <textarea key={state.nonce} ref={box} defaultValue={state.text} rows={7} className={`${inputClass} min-h-40`} />
          </label>
          <p className="text-label-md text-text-muted">{labels.neverSent}</p>
          <div className="flex flex-wrap gap-sm">
            <Button
              type="button"
              icon="content_copy"
              onClick={async () => {
                await navigator.clipboard.writeText(current());
                setCopied(state.nonce ?? 0);
              }}
            >
              {copied === state.nonce ? labels.copied : labels.copy}
            </Button>
            <Button
              type="button"
              icon="chat"
              onClick={() => window.open(`https://wa.me/${waNumber}?text=${encodeURIComponent(current())}`, "_blank", "noopener,noreferrer")}
            >
              {labels.openWhatsApp}
            </Button>
            <Button type="submit" icon="refresh" disabled={pending}>
              {pending ? labels.drafting : labels.redraft}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-sm">
          <Button type="submit" icon="edit_note" disabled={pending}>
            {pending ? labels.drafting : label}
          </Button>
        </div>
      )}
      <FormError message={state.error} />
    </form>
  );
}
