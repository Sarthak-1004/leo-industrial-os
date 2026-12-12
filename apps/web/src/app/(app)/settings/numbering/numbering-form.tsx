"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { SalesSettings } from "@/lib/data/sales";
import { saveSalesSettings } from "@/lib/sales/actions";

export function NumberingForm({ settings, labels }: { settings: SalesSettings; labels: Messages["sales"]["numbering"] }) {
  const [state, action, pending] = useActionState(saveSalesSettings, {} as FormState);
  const fe = state.fieldErrors ?? {};
  const v = (k: string, d: string | number) => state.values?.[k] ?? String(d);
  return (
    <form action={action} className="grid max-w-3xl gap-md md:grid-cols-3">
      <Field label={labels.enquiry} name="enquiry" defaultValue={v("enquiry", settings.prefixes.enquiry)} error={fe.enquiry} maxLength={8} className="font-mono" />
      <Field label={labels.quotation} name="quotation" defaultValue={v("quotation", settings.prefixes.quotation)} error={fe.quotation} maxLength={8} className="font-mono" />
      <Field label={labels.order} name="order" defaultValue={v("order", settings.prefixes.order)} error={fe.order} maxLength={8} className="font-mono" />
      <Field label={labels.validity} name="validity" type="number" min={1} max={180} defaultValue={v("validity", settings.validityDays)} error={fe.validity} />
      <Field label={labels.creditDays} name="creditDays" type="number" min={1} max={365} defaultValue={v("creditDays", settings.creditOverdueDays)} error={fe.creditDays} className="md:col-span-2" />
      <label className="flex flex-col gap-xs md:col-span-3">
        <span className="text-label-md text-text-muted">{labels.terms}</span>
        <textarea name="terms" rows={4} maxLength={2000} defaultValue={v("terms", settings.terms ?? "")} className={inputClass} />
      </label>
      <div className="flex items-center gap-sm md:col-span-3">
        <Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button>
        <FormError message={state.error} />
        {state.ok && state.message && <span role="status" className="text-label-md text-success-text">{state.message}</span>}
      </div>
    </form>
  );
}
