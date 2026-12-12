"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { decideWriteback, requestWriteback, saveWritebackSettings } from "@/lib/intelligence/actions";

export function WritebackSettingsForm({ enabled, bankLedger, salesLedger, labels }: { enabled: boolean; bankLedger: string | null; salesLedger: string | null; labels: Messages["writeback"] }) {
  const [state, action, pending] = useActionState(saveWritebackSettings, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <label className="flex items-center gap-sm text-body-md font-medium">
        <input type="checkbox" name="enabled" defaultChecked={enabled} className="h-5 w-5 accent-kesarix-orange" />
        {labels.enable}
      </label>
      <div className="grid gap-sm sm:grid-cols-2">
        <Field label={labels.bankLedger} name="bankLedger" defaultValue={bankLedger ?? ""} maxLength={200} placeholder="HDFC Bank" />
        <Field label={labels.salesLedger} name="salesLedger" defaultValue={salesLedger ?? ""} maxLength={200} placeholder="Sales GST 18%" />
      </div>
      <p className="text-label-md text-text-muted">{labels.pcNote}</p>
      <p className="text-label-md text-text-muted">{labels.taxNote}</p>
      <FormError message={state.error} />
      <div className="flex items-center gap-sm">
        <Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button>
        {state.ok && <span role="status" className="text-label-md text-success-text">{state.message}</span>}
      </div>
    </form>
  );
}

/** Approve or reject (with a reason); failed ones can be approved again to retry. */
export function DecideWriteback({ id, failed, labels }: { id: string; failed: boolean; labels: Messages["writeback"] }) {
  const [state, action, pending] = useActionState(decideWriteback, {} as FormState);
  const [rejecting, setRejecting] = useState(false);
  if (state.ok) return <span className="text-label-md text-success-text">✓</span>;
  return (
    <form action={action} className="flex flex-col gap-xs">
      <input type="hidden" name="id" value={id} />
      {rejecting && <Field label={labels.reason} name="reason" required maxLength={500} />}
      <div className="flex flex-wrap gap-xs">
        {!rejecting && <Button type="submit" name="decision" value="approve" variant="primary" disabled={pending}>{failed ? labels.retry : labels.approve}</Button>}
        {rejecting
          ? <Button type="submit" name="decision" value="reject" disabled={pending}>{labels.reject}</Button>
          : <Button onClick={() => setRejecting(true)}>{labels.reject}</Button>}
      </div>
      <FormError message={state.error} />
    </form>
  );
}

/** "Send to Tally" on a receipt or an order: queues it for owner/admin approval. */
export function SendToTally({ kind, sourceId, back, labels }: { kind: "receipt" | "sales_order"; sourceId: string; back: string; labels: Messages["writeback"] }) {
  const [state, action, pending] = useActionState(requestWriteback, {} as FormState);
  if (state.ok) return <span role="status" className="text-label-md text-success-text">{state.message}</span>;
  return (
    <form action={action} className="flex flex-col gap-xs">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="sourceId" value={sourceId} />
      <input type="hidden" name="back" value={back} />
      <div><Button type="submit" icon="upload" disabled={pending}>{labels.send}</Button></div>
      <FormError message={state.error} />
    </form>
  );
}
