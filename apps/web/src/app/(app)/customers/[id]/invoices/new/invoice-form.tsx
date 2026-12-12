"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { createInvoice } from "../../../actions";

export function InvoiceForm({ customerId, today, paymentTermsDays, labels, optional }: {
  customerId: string;
  today: string;
  paymentTermsDays: number;
  labels: Messages["invoiceForm"];
  optional: string;
}) {
  const [state, action, pending] = useActionState(createInvoice, {} as FormState);
  const fe = state.fieldErrors ?? {};
  const v = (name: string, fallback = "") => state.values?.[name] ?? fallback;
  return (
    <Card>
      <form action={action} className="grid max-w-2xl gap-md md:grid-cols-2">
        <input type="hidden" name="customerId" value={customerId} />
        <div className="md:col-span-2">
          <FormError message={state.error} />
        </div>
        <Field label={labels.invoiceRef} name="invoiceRef" required maxLength={60} defaultValue={v("invoiceRef")} error={fe.invoiceRef} className="md:col-span-2" />
        <Field label={labels.invoiceDate} name="invoiceDate" type="date" required max={today} defaultValue={v("invoiceDate", today)} error={fe.invoiceDate} />
        <Field
          label={labels.dueDate}
          name="dueDate"
          type="date"
          optionalLabel={optional}
          defaultValue={v("dueDate")}
          hint={fill(labels.dueHint, { days: paymentTermsDays })}
          error={fe.dueDate}
        />
        <Field label={labels.amount} name="amount" inputMode="decimal" required placeholder="1,40,000" defaultValue={v("amount")} error={fe.amount} />
        <Field label={labels.notes} name="notes" optionalLabel={optional} maxLength={1000} defaultValue={v("notes")} />
        <div className="md:col-span-2">
          <Button type="submit" variant="primary" disabled={pending}>
            {labels.save}
          </Button>
        </div>
      </form>
    </Card>
  );
}
