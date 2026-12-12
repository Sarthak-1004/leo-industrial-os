"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { type LinkState, recordDispatch, reverseDispatch, shareOrderLink } from "@/lib/inventory/actions";

type Line = { id: string; description: string; qty: number; dispatched: number; unit: string };

/** ORD-06/07: dispatch now; pending quantities are prefilled and editable. */
export function DispatchForm({ orderId, lines, today, canOverride, godowns, godownLabel, labels }: {
  orderId: string;
  lines: Line[];
  today: string;
  canOverride: boolean;
  godowns: { id: string; name: string }[];
  godownLabel: string;
  labels: Messages["dispatch"];
}) {
  const [state, action, pending] = useActionState(recordDispatch, {} as FormState);
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(lines.map((l) => [l.id, String(Math.max(l.qty - l.dispatched, 0))])));
  const over = lines.some((l) => Number(qty[l.id] || 0) > l.qty - l.dispatched);
  if (state.ok) return <p role="status" className="text-label-md text-success-text">✓</p>;
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="orderId" value={orderId} />
      <ul className="flex flex-col gap-xs">
        {lines.map((l) => (
          <li key={l.id} className="flex items-center justify-between gap-sm">
            <span className="min-w-0 text-body-sm">
              <span className="block truncate">{l.description}</span>
              <span className="text-label-md text-text-muted">{fill(labels.pending, { qty: Math.max(l.qty - l.dispatched, 0), unit: l.unit })}</span>
            </span>
            <label className="flex w-36 items-center gap-xs">
              <span className="sr-only">{labels.qtyNow}</span>
              <input name={`qty:${l.id}`} inputMode="decimal" value={qty[l.id]} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} className={`${inputClass} text-right`} />
              <span className="text-label-md text-text-muted">{l.unit}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-sm">
        <Field label={labels.date} name="date" type="date" defaultValue={today} max={today} />
        <Field label={labels.transporter} name="transporter" maxLength={120} />
        <Field label={labels.lr} name="lr" maxLength={60} />
        <Field label={labels.vehicle} name="vehicle" maxLength={20} placeholder="GJ-16-AV-7742" />
        <Field label={labels.eway} name="eway" inputMode="numeric" maxLength={14} />
        <Field label={labels.invoiceRef} name="invoiceRef" maxLength={60} />
        {godowns.length > 1 && (
          <Field label={godownLabel} name="locationId" className="col-span-2">
            <select name="locationId" className={inputClass}>
              {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
        )}
      </div>
      {over && (canOverride ? <Field label={labels.override} name="override" required maxLength={500} /> : <p className="text-label-md text-warning-text">{labels.overrideHint}</p>)}
      <p className="text-label-md text-text-muted">{labels.notify}</p>
      <FormError message={state.error} />
      <div><Button type="submit" variant="primary" icon="local_shipping" disabled={pending || (over && !canOverride)}>{labels.save}</Button></div>
    </form>
  );
}

export function ReverseDispatch({ orderId, dispatchId, labels }: { orderId: string; dispatchId: string; labels: Messages["dispatch"] }) {
  const [state, action, pending] = useActionState(reverseDispatch, {} as FormState);
  if (state.ok) return null;
  return (
    <details>
      <summary className="cursor-pointer text-label-md text-danger-text">{labels.reverse}</summary>
      <form action={action} className="mt-xs flex flex-col gap-xs">
        <input type="hidden" name="orderId" value={orderId} />
        <input type="hidden" name="dispatchId" value={dispatchId} />
        <Field label={labels.reverseReason} name="reason" required maxLength={500} />
        <FormError message={state.error} />
        <div><Button type="submit" disabled={pending}>{labels.reverse}</Button></div>
      </form>
    </details>
  );
}

export function ShareOrderLink({ orderId, labels, copy }: { orderId: string; labels: Messages["dispatch"]; copy: { copy: string; copied: string; whatsapp: string } }) {
  const [state, action, pending] = useActionState(shareOrderLink, {} as LinkState);
  const [copied, setCopied] = useState(false);
  if (state.url) {
    return (
      <div className="flex flex-col gap-xs rounded-md bg-info-tint p-sm text-info-text">
        <p className="text-label-md">{labels.shareInfo}</p>
        <code className="break-all font-mono text-mono-sm text-on-surface">{state.url}</code>
        <div className="flex gap-sm">
          <Button icon="content_copy" onClick={async () => { await navigator.clipboard.writeText(state.url!); setCopied(true); }}>{copied ? copy.copied : copy.copy}</Button>
          <a href={`https://wa.me/?text=${encodeURIComponent(state.url)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-md border border-border bg-surface px-md py-sm text-label-lg text-on-surface">{copy.whatsapp}</a>
        </div>
      </div>
    );
  }
  return (
    <form action={action}>
      <input type="hidden" name="orderId" value={orderId} />
      <Button type="submit" icon="link" disabled={pending}>{labels.share}</Button>
      <FormError message={state.error} />
    </form>
  );
}
