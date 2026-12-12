"use client";

import { useActionState, useState } from "react";
import { type EditorItem, type EditorLine, LineEditor } from "@/components/sales/line-editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { savePurchaseOrder } from "@/lib/purchasing/actions";

export type SupplierOption = { id: string; name: string; city: string | null; interstate: boolean };

/** PUR-01: purchase order (new or draft edit). GST is IGST when the supplier is in another state. */
export function PoForm({ poId, suppliers, items, initial, labels, lineLabels, totalsLabels }: {
  poId?: string;
  suppliers: SupplierOption[];
  items: EditorItem[];
  initial: { supplierId: string; orderDate: string; expectedDate: string; terms: string; notes: string; lines: EditorLine[] };
  labels: Messages["purchasing"];
  lineLabels: Messages["sales"]["lines"];
  totalsLabels: Parameters<typeof LineEditor>[0]["totalsLabels"];
}) {
  const [state, action, pending] = useActionState(savePurchaseOrder, {} as FormState);
  const [supplierId, setSupplierId] = useState(initial.supplierId);
  const supplier = suppliers.find((s) => s.id === supplierId);
  return (
    <form action={action} className="flex flex-col gap-md">
      {poId && <input type="hidden" name="poId" value={poId} />}
      <FormError message={state.error} />
      <Card className="grid gap-md md:grid-cols-3">
        <Field label={labels.supplier} name="supplierId" error={state.fieldErrors?.supplierId} className="md:col-span-3">
          <select name="supplierId" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required className={inputClass}>
            <option value="">—</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.city ? `${s.name}, ${s.city}` : s.name}</option>)}
          </select>
        </Field>
        <Field label={labels.orderDate} name="orderDate" type="date" defaultValue={state.values?.orderDate ?? initial.orderDate} required />
        <Field label={labels.expectedDate} name="expectedDate" type="date" defaultValue={state.values?.expectedDate ?? initial.expectedDate} />
        <span />
        <label className="flex flex-col gap-xs md:col-span-2">
          <span className="text-label-md text-text-muted">{labels.terms}</span>
          <textarea name="terms" rows={2} maxLength={2000} defaultValue={state.values?.terms ?? initial.terms} className={inputClass} />
        </label>
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{labels.notes}</span>
          <textarea name="notes" rows={2} maxLength={2000} defaultValue={state.values?.notes ?? initial.notes} className={inputClass} />
        </label>
      </Card>
      <Card>
        <LineEditor items={items} customerId={null} interstate={supplier?.interstate ?? false} initial={initial.lines} labels={lineLabels} totalsLabels={totalsLabels} />
      </Card>
      <div><Button type="submit" icon="save" disabled={pending}>{labels.save}</Button></div>
    </form>
  );
}
