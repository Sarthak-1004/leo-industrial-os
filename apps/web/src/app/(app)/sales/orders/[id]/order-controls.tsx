"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { OrderStatus } from "@/lib/data/sales";
import { formatINR } from "@/lib/format";
import { setOrderStatus, type StatusState } from "@/lib/sales/actions";

type Labels = Messages["sales"]["orders"] & { holdInfo: string; requestApproval: string };

const NEXT: Record<OrderStatus, OrderStatus[]> = {
  draft: ["confirmed", "cancelled"],
  confirmed: ["in_progress", "on_hold", "cancelled"],
  in_progress: ["on_hold", "cancelled"],
  on_hold: ["confirmed", "in_progress", "cancelled"],
  partially_dispatched: ["on_hold"],
  dispatched: ["completed"],
  completed: [],
  cancelled: [],
};

/** ORD-03 status changes; confirming runs the credit check and may ask for an override reason (CRED-02). */
export function OrderControls({ orderId, status, customerName, labels, statusLabels }: {
  orderId: string;
  status: OrderStatus;
  customerName: string;
  labels: Labels;
  statusLabels: Messages["sales"]["orderStatus"];
}) {
  const [state, action, pending] = useActionState(setOrderStatus, {} as StatusState);
  const options = NEXT[status];
  const [chosen, setNext] = useState<OrderStatus | "">(options[0] ?? "");
  // After a status change the options change too; a stale choice would submit no status at all.
  const next = chosen && options.includes(chosen) ? chosen : (options[0] ?? "");
  if (options.length === 0) return null;
  const credit = state.credit;
  return (
    <Card>
      <form action={action} className="flex flex-col gap-sm">
        <input type="hidden" name="orderId" value={orderId} />
        <h2 className="text-title-md">{status === "draft" ? labels.confirm : labels.setStatus}</h2>
        <Field label={labels.setStatus} name="status">
          <select name="status" value={next} onChange={(e) => setNext(e.target.value as OrderStatus)} className={inputClass}>
            {options.map((s) => <option key={s} value={s}>{statusLabels[s]}</option>)}
          </select>
        </Field>
        <Field label={next === "cancelled" ? labels.cancelReason : labels.statusNote} name="note" required={next === "cancelled"} maxLength={1000} />
        {credit && (
          <div role="alert" className="flex flex-col gap-sm rounded-md bg-warning-tint p-sm text-label-md text-warning-text">
            <p>{fill(labels.creditBlocked, { customer: customerName, days: credit.overdue_days_threshold, overdue: formatINR(credit.overdue_paise), oldest: credit.oldest_days })}</p>
            {state.hold && <p>{labels.holdInfo}</p>}
            <Field label={labels.creditReason} name="creditReason" required maxLength={500} />
          </div>
        )}
        <FormError message={state.error} />
        {state.ok && state.message && <p role="status" className="text-label-md text-success-text">{state.message}</p>}
        <div>
          <Button type="submit" variant="primary" disabled={pending || !next}>{credit ? (state.hold ? labels.requestApproval : labels.confirmAnyway) : labels.apply}</Button>
        </div>
      </form>
    </Card>
  );
}
