"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import { createPaymentLink, type LinkState } from "@/lib/operate/admin-actions";

/** COL-11: a Razorpay link for what the customer owes, ready to paste into WhatsApp. */
export function PaymentLinkForm({ customerId, defaultRupees, phone, labels }: {
  customerId: string;
  defaultRupees: string;
  phone: string | null;
  labels: { amount: string; description: string; create: string; created: string; copy: string; copied: string; whatsapp: string };
}) {
  const [state, action, pending] = useActionState(createPaymentLink, {} as LinkState);
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-sm">
      <form action={action} className="flex flex-wrap items-end gap-sm">
        <input type="hidden" name="customerId" value={customerId} />
        <Field label={labels.amount} name="amount" inputMode="decimal" defaultValue={defaultRupees} required className="w-40 tabular-nums" error={state.fieldErrors?.amount} />
        <Field label={labels.description} name="description" maxLength={200} className="min-w-48 flex-1" />
        <Button type="submit" variant="primary" icon="link" disabled={pending}>{labels.create}</Button>
      </form>
      <FormError message={state.error} />
      {state.url && (
        <div className="flex flex-col gap-sm rounded-md bg-info-tint p-sm text-info-text">
          <p className="text-label-md">{labels.created}</p>
          <code className="break-all font-mono text-mono-sm text-on-surface">{state.url}</code>
          <div className="flex flex-wrap gap-sm">
            <Button icon="content_copy" onClick={async () => { await navigator.clipboard.writeText(state.url!); setCopied(true); }}>{copied ? labels.copied : labels.copy}</Button>
            <a href={`https://wa.me/${phone ?? ""}?text=${encodeURIComponent(state.url)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-md border border-border bg-surface px-md py-sm text-label-lg text-on-surface">{labels.whatsapp}</a>
          </div>
        </div>
      )}
    </div>
  );
}
