"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { PoStatus } from "@/lib/data/operate";
import { type LinkState, recordGoodsReceipt, setPoStatus, sharePoLink } from "@/lib/purchasing/actions";

const NEXT: Record<PoStatus, PoStatus[]> = {
  draft: ["approved", "cancelled"],
  approved: ["sent", "cancelled"],
  sent: ["cancelled", "closed"],
  partially_received: ["closed"],
  received: ["closed"],
  closed: [],
  cancelled: [],
};

/** PUR-02: approve (owners/admins), mark sent, close or cancel with a reason. */
export function PoStatusControls({ poId, status, canApprove, labels }: { poId: string; status: PoStatus; canApprove: boolean; labels: Messages["purchasing"] }) {
  const [state, action, pending] = useActionState(setPoStatus, {} as FormState);
  const options = NEXT[status].filter((s) => s !== "approved" || canApprove);
  const [chosen, setNext] = useState<PoStatus | "">(options[0] ?? "");
  // After a status change the options change too; a stale choice would submit no status at all.
  const next = chosen && options.includes(chosen) ? chosen : (options[0] ?? "");
  if (NEXT[status].length === 0) return null;
  const verb: Partial<Record<PoStatus, string>> = { approved: labels.approve, sent: labels.send, closed: labels.close, cancelled: labels.cancel };
  const needsReason = (next === "cancelled" || next === "closed") && status !== "received";
  return (
    <Card>
      <form action={action} className="flex flex-col gap-sm">
        <input type="hidden" name="poId" value={poId} />
        {status === "draft" && !canApprove && <p className="text-label-md text-warning-text">{labels.approveOnly}</p>}
        {options.length > 0 && (
          <>
            <Field label={labels.cols.status} name="status">
              <select name="status" value={next} onChange={(e) => setNext(e.target.value as PoStatus)} className={inputClass}>
                {options.map((s) => <option key={s} value={s}>{verb[s] ?? labels.status[s]}</option>)}
              </select>
            </Field>
            <Field label={labels.reason} name="note" required={needsReason} maxLength={1000} />
            <FormError message={state.error} />
            <div><Button type="submit" variant="primary" disabled={pending || !next}>{next ? verb[next] ?? labels.status[next] : "—"}</Button></div>
          </>
        )}
      </form>
    </Card>
  );
}

type GrnLine = { id: string; description: string; qty: number; received: number; unit: string; batchTracked: boolean };

/** PUR-03: receive goods against the PO; pending quantities are prefilled. */
export function GrnForm({ poId, lines, godowns, today, canOverride, labels }: {
  poId: string;
  lines: GrnLine[];
  godowns: { id: string; name: string }[];
  today: string;
  canOverride: boolean;
  labels: Messages["purchasing"];
}) {
  const [state, action, pending] = useActionState(recordGoodsReceipt, {} as FormState);
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(lines.map((l) => [l.id, String(Math.max(l.qty - l.received, 0))])));
  const over = lines.some((l) => Number(qty[l.id] || 0) > l.qty - l.received);
  if (state.ok) return <p role="status" className="text-label-md text-success-text">✓ {labels.saveGrn}</p>;
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="poId" value={poId} />
      <ul className="flex flex-col gap-sm">
        {lines.map((l) => (
          <li key={l.id} className="flex flex-col gap-xs border-b border-border pb-sm last:border-0">
            <div className="flex items-center justify-between gap-sm">
              <span className="min-w-0 text-body-sm">
                <span className="block truncate">{l.description}</span>
                <span className="text-label-md text-text-muted">{fill(labels.pendingQty, { qty: Math.max(l.qty - l.received, 0), unit: l.unit })}</span>
              </span>
              <label className="flex w-36 items-center gap-xs">
                <span className="sr-only">{labels.receiveNow}</span>
                <input name={`qty:${l.id}`} inputMode="decimal" value={qty[l.id]} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} className={`${inputClass} text-right`} />
                <span className="text-label-md text-text-muted">{l.unit}</span>
              </label>
            </div>
            {l.batchTracked && Number(qty[l.id] || 0) > 0 && (
              <div className="grid grid-cols-3 gap-xs">
                <Field label={labels.batchNo} name={`batch:${l.id}`} required maxLength={40} />
                <Field label={labels.mfg} name={`mfg:${l.id}`} type="date" max={today} />
                <Field label={labels.expiry} name={`expiry:${l.id}`} type="date" />
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-sm">
        <Field label={labels.receivedOn} name="receivedOn" type="date" defaultValue={today} max={today} />
        <Field label={labels.godown} name="locationId">
          <select name="locationId" className={inputClass}>
            {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label={labels.invoiceRef} name="invoiceRef" maxLength={60} className="col-span-2" />
      </div>
      {over && (canOverride ? <Field label={labels.override} name="override" required maxLength={500} /> : <p className="text-label-md text-warning-text">{labels.overrideHint}</p>)}
      <FormError message={state.error} />
      <div><Button type="submit" variant="primary" icon="inventory" disabled={pending || (over && !canOverride)}>{labels.saveGrn}</Button></div>
    </form>
  );
}

export function SharePoLink({ poId, labels, copy }: { poId: string; labels: Messages["purchasing"]; copy: { copy: string; copied: string; whatsapp: string } }) {
  const [state, action, pending] = useActionState(sharePoLink, {} as LinkState);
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
    <form action={action} className="flex flex-col gap-xs">
      <input type="hidden" name="poId" value={poId} />
      <div><Button type="submit" icon="link" disabled={pending}>{labels.share}</Button></div>
      <FormError message={state.error} />
    </form>
  );
}
