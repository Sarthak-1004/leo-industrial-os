"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { quotationAction, shareQuotation, type ShareState } from "@/lib/sales/actions";
import { AttachmentUploader } from "@/components/attachments/attachment-uploader";

function Intent({ id, intent, label, icon, variant = "secondary", children }: {
  id: string;
  intent: string;
  label: string;
  icon?: string;
  variant?: "primary" | "secondary" | "ghost";
  children?: React.ReactNode;
}) {
  const [state, action, pending] = useActionState(quotationAction, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="quotationId" value={id} />
      <input type="hidden" name="intent" value={intent} />
      {children}
      <div><Button type="submit" variant={variant} icon={icon} disabled={pending}>{label}</Button></div>
      <FormError message={state.error} />
    </form>
  );
}

/** Lifecycle of a sent quotation: share, accept/reject with evidence, convert, revise, duplicate. */
export function QuotationActions({ id, status, isLatest, phone, order, canCreate, canOrder, labels, attachmentLabels }: {
  id: string;
  status: string;
  isLatest: boolean;
  phone: string | null;
  order: { id: string; number: string } | null;
  canCreate: boolean;
  canOrder: boolean;
  labels: Messages["sales"]["quotations"] & { copy: string; copied: string; whatsapp: string };
  /** Null in demo mode, where nothing can be uploaded. */
  attachmentLabels: Messages["attachments"] | null;
}) {
  const [share, shareAction, sharing] = useActionState(shareQuotation, {} as ShareState);
  const [copied, setCopied] = useState(false);
  const [decision, setDecision] = useState<"accept" | "reject" | null>(null);

  return (
    <Card className="flex flex-col gap-md">
      {order && <Link href={`/sales/orders/${order.id}`} className="text-label-lg text-info hover:underline">{fill(labels.openOrder, { number: order.number })}</Link>}
      {canCreate && (status === "sent" || status === "accepted" || status === "expired") && (
        share.url ? (
          <div className="flex flex-col gap-sm rounded-md bg-info-tint p-sm text-info-text">
            <p className="text-label-md">{labels.shareInfo}</p>
            <code className="break-all font-mono text-mono-sm text-on-surface">{share.url}</code>
            <div className="flex flex-wrap gap-sm">
              <Button icon="content_copy" onClick={async () => { await navigator.clipboard.writeText(share.url!); setCopied(true); }}>{copied ? labels.copied : labels.copy}</Button>
              <a href={`https://wa.me/${phone ?? ""}?text=${encodeURIComponent(share.url)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-md border border-border bg-surface px-md py-sm text-label-lg text-on-surface">{labels.whatsapp}</a>
            </div>
          </div>
        ) : (
          <form action={shareAction}>
            <input type="hidden" name="quotationId" value={id} />
            <Button type="submit" icon="ios_share" disabled={sharing}>{labels.share}</Button>
            <FormError message={share.error} />
          </form>
        )
      )}
      {canCreate && status === "sent" && (
        <div className="flex flex-col gap-sm">
          <div className="flex flex-wrap gap-sm">
            <Button variant={decision === "accept" ? "primary" : "secondary"} icon="task_alt" onClick={() => setDecision("accept")}>{labels.accept}</Button>
            <Button variant="ghost" icon="block" onClick={() => setDecision("reject")}>{labels.reject}</Button>
          </div>
          {decision && (
            <Intent id={id} intent={decision} label={decision === "accept" ? labels.accept : labels.reject} variant="primary">
              <Field label={decision === "accept" ? labels.evidence : labels.rejectReason} name="text" required maxLength={1000} />
              {/* QUO-09: the customer's PO, email or chat screenshot is kept with the quotation. */}
              {attachmentLabels && (
                <AttachmentUploader entityType="quotation" entityId={id} labels={attachmentLabels} hint={labels.evidenceFileHint} camera />
              )}
            </Intent>
          )}
        </div>
      )}
      {canOrder && status === "accepted" && !order && (
        <Intent id={id} intent="convert" label={labels.convert} icon="shopping_cart_checkout" variant="primary" />
      )}
      {canCreate && (
        <div className="flex flex-wrap gap-sm border-t border-border pt-md">
          {isLatest && (status === "sent" || status === "rejected" || status === "expired") && <Intent id={id} intent="revise" label={labels.revise} icon="edit_note" />}
          <Intent id={id} intent="duplicate" label={labels.duplicate} icon="content_copy" variant="ghost" />
        </div>
      )}
    </Card>
  );
}
