"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { type LinkState, sharePortalLink } from "@/lib/intelligence/actions";

/** Customer portal: one expiring link with invoices, payments, orders and quotations. */
export function SharePortalLink({ customerId, labels }: { customerId: string; labels: { share: string; info: string; copy: string; copied: string; whatsapp: string } }) {
  const [state, action, pending] = useActionState(sharePortalLink, {} as LinkState);
  const [copied, setCopied] = useState(false);
  if (state.url) {
    return (
      <div className="flex w-full flex-col gap-xs rounded-md bg-info-tint p-sm text-info-text">
        <p className="text-label-md">{labels.info}</p>
        <code className="break-all font-mono text-mono-sm text-on-surface">{state.url}</code>
        <div className="flex gap-sm">
          <Button icon="content_copy" onClick={async () => { await navigator.clipboard.writeText(state.url!); setCopied(true); }}>{copied ? labels.copied : labels.copy}</Button>
          <a href={`https://wa.me/?text=${encodeURIComponent(state.url)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-md border border-border bg-surface px-md py-sm text-label-lg text-on-surface">{labels.whatsapp}</a>
        </div>
      </div>
    );
  }
  return (
    <form action={action}>
      <input type="hidden" name="customerId" value={customerId} />
      <Button type="submit" icon="account_box" disabled={pending}>{labels.share}</Button>
      <FormError message={state.error} />
    </form>
  );
}
