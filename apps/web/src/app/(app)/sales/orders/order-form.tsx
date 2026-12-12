"use client";

import { useActionState, useState } from "react";
import { CreditWarning } from "@/components/sales/credit-warning";
import { type EditorItem, type EditorLine, LineEditor } from "@/components/sales/line-editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { CustomerOption } from "@/lib/data/sales";
import { saveOrder } from "@/lib/sales/actions";

/** ORD-01/02: direct order (or draft edit). Lines are locked when the order came from a quotation. */
export function OrderForm({ orderId, fromQuotation, customers, items, initial, labels, quoteLabels, lineLabels, totalsLabels }: {
  orderId?: string;
  fromQuotation: boolean;
  customers: CustomerOption[];
  items: EditorItem[];
  initial: { customerId: string; orderDate: string; requestedDate: string; poRef: string; deliveryAddress: string; notes: string; lines: EditorLine[] };
  labels: Messages["sales"]["orders"];
  quoteLabels: { creditWarning: string; overLimit: string; customer: string };
  lineLabels: Messages["sales"]["lines"];
  totalsLabels: Parameters<typeof LineEditor>[0]["totalsLabels"];
}) {
  const [state, action, pending] = useActionState(saveOrder, {} as FormState);
  const [customerId, setCustomerId] = useState(initial.customerId);
  const customer = customers.find((c) => c.id === customerId);
  return (
    <form action={action} className="flex flex-col gap-md">
      {orderId && <input type="hidden" name="orderId" value={orderId} />}
      {fromQuotation && <input type="hidden" name="fromQuotation" value="yes" />}
      <FormError message={state.error} />
      <CreditWarning customerId={customerId || null} customerName={customer?.name ?? ""} labels={quoteLabels} />
      <Card className="grid gap-md md:grid-cols-3">
        <Field label={quoteLabels.customer} name="customerId" error={state.fieldErrors?.customerId} className="md:col-span-3">
          <select name="customerId" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required disabled={fromQuotation} className={inputClass}>
            <option value="">—</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.city ? `${c.name}, ${c.city}` : c.name}</option>)}
          </select>
        </Field>
        {fromQuotation && <input type="hidden" name="customerId" value={customerId} />}
        <Field label={labels.orderDate} name="orderDate" type="date" defaultValue={initial.orderDate} required />
        <Field label={labels.requestedDate} name="requestedDate" type="date" defaultValue={initial.requestedDate} />
        <Field label={labels.poRef} name="poRef" defaultValue={initial.poRef} maxLength={80} />
        <label className="flex flex-col gap-xs md:col-span-2">
          <span className="text-label-md text-text-muted">{labels.deliveryAddress}</span>
          <textarea name="deliveryAddress" rows={2} maxLength={500} defaultValue={initial.deliveryAddress} className={inputClass} />
        </label>
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{labels.notes}</span>
          <textarea name="notes" rows={2} maxLength={2000} defaultValue={initial.notes} className={inputClass} />
        </label>
      </Card>
      {fromQuotation ? (
        <p className="text-label-md text-text-muted">{labels.linesLocked}</p>
      ) : (
        <Card>
          <LineEditor items={items} customerId={customerId || null} interstate={customer?.interstate ?? false} initial={initial.lines} labels={lineLabels} totalsLabels={totalsLabels} />
        </Card>
      )}
      <div><Button type="submit" icon="save" disabled={pending}>{labels.save}</Button></div>
    </form>
  );
}
