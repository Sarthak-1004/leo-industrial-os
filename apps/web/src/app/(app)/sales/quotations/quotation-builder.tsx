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
import { saveQuotation } from "@/lib/sales/actions";

/** QUO-01 builder for a new quotation or a draft. */
export function QuotationBuilder({ quotationId, enquiryId, customers, items, initial, labels, lineLabels, totalsLabels, approvalNoteLabel }: {
  quotationId?: string;
  enquiryId?: string | null;
  customers: CustomerOption[];
  items: EditorItem[];
  initial: { customerId: string; quoteDate: string; validUntil: string; terms: string; notes: string; lines: EditorLine[] };
  labels: Messages["sales"]["quotations"];
  lineLabels: Messages["sales"]["lines"];
  totalsLabels: Parameters<typeof LineEditor>[0]["totalsLabels"];
  /** QUO-11: when approval rules apply to this person, a note travels with the request. */
  approvalNoteLabel?: string;
}) {
  const [state, action, pending] = useActionState(saveQuotation, {} as FormState);
  const [customerId, setCustomerId] = useState(state.values?.customerId ?? initial.customerId);
  const customer = customers.find((c) => c.id === customerId);

  return (
    <form action={action} className="flex flex-col gap-md">
      {quotationId && <input type="hidden" name="quotationId" value={quotationId} />}
      {enquiryId && <input type="hidden" name="enquiryId" value={enquiryId} />}
      <FormError message={state.error} />
      <CreditWarning customerId={customerId || null} customerName={customer?.name ?? ""} labels={labels} />
      <Card className="grid gap-md md:grid-cols-3">
        <Field label={labels.customer} name="customerId" error={state.fieldErrors?.customerId} className="md:col-span-3">
          <select name="customerId" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required className={inputClass}>
            <option value="">—</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.city ? `${c.name}, ${c.city}` : c.name}</option>)}
          </select>
        </Field>
        <Field label={labels.quoteDate} name="quoteDate" type="date" defaultValue={initial.quoteDate} required />
        <Field label={labels.validUntil} name="validUntil" type="date" defaultValue={initial.validUntil} required />
        <div />
        <label className="flex flex-col gap-xs md:col-span-2">
          <span className="text-label-md text-text-muted">{labels.terms}</span>
          <textarea name="terms" rows={3} maxLength={2000} defaultValue={initial.terms} className={inputClass} />
        </label>
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{labels.notes}</span>
          <textarea name="notes" rows={3} maxLength={2000} defaultValue={initial.notes} className={inputClass} />
        </label>
      </Card>
      <Card>
        <LineEditor items={items} customerId={customerId || null} interstate={customer?.interstate ?? false} initial={initial.lines} labels={lineLabels} totalsLabels={totalsLabels} />
      </Card>
      {approvalNoteLabel && (
        <Field label={approvalNoteLabel} name="approvalNote" maxLength={500} defaultValue={state.values?.approvalNote ?? ""} />
      )}
      <div className="flex flex-wrap gap-sm">
        <Button type="submit" name="intent" value="save" icon="save" disabled={pending}>{labels.save}</Button>
        <Button type="submit" name="intent" value="send" variant="primary" icon="send" disabled={pending}>{labels.send}</Button>
      </div>
    </form>
  );
}
