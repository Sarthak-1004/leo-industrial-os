"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { GstinFetch } from "@/components/ui/gstin-fetch";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { Supplier } from "@/lib/data/operate";
import { saveSupplier } from "@/lib/purchasing/actions";

/** CRM-02: supplier master, including whether they are a job worker (JOB-01). */
export function SupplierForm({ supplier, labels, optional, gstLabels }: { supplier?: Supplier; labels: Messages["suppliers"]; optional: string; gstLabels?: { fetch: string; fetched: string } }) {
  const [state, action, pending] = useActionState(saveSupplier, {} as FormState);
  const fe = state.fieldErrors ?? {};
  const v = (name: string, fallback: string | number | null | undefined) => state.values?.[name] ?? String(fallback ?? "");
  return (
    <form action={action} className="flex max-w-3xl flex-col gap-md">
      {supplier && <input type="hidden" name="supplierId" value={supplier.id} />}
      <FormError message={state.error} />
      {state.ok && <p role="status" className="text-label-md text-success-text">✓</p>}
      <Card className="grid gap-md sm:grid-cols-2">
        <Field label={labels.name} name="name" defaultValue={v("name", supplier?.name)} required maxLength={200} error={fe.name} className="sm:col-span-2" />
        <Field label={labels.code} name="code" defaultValue={v("code", supplier?.code)} maxLength={40} optionalLabel={optional} />
        <Field label={labels.gstin} name="gstin" defaultValue={v("gstin", supplier?.gstin)} maxLength={15} optionalLabel={optional} error={fe.gstin} className="font-mono"
          hint={gstLabels && <GstinFetch fields={{ name: "name", city: "city", address: "address" }} labels={gstLabels} />} />
        <label className="flex flex-col gap-xs sm:col-span-2">
          <span className="text-label-md text-text-muted">{labels.address}</span>
          <textarea name="address" rows={2} maxLength={500} defaultValue={v("address", supplier?.address)} className={inputClass} />
        </label>
        <Field label={labels.city} name="city" defaultValue={v("city", supplier?.city)} maxLength={80} />
        <Field label={labels.terms} name="terms" inputMode="numeric" defaultValue={v("terms", supplier?.paymentTermsDays ?? 30)} error={fe.terms} />
        <Field label={labels.contact} name="contactName" defaultValue={v("contactName", supplier?.contactName)} maxLength={120} optionalLabel={optional} />
        <Field label={labels.phone} name="phone" inputMode="tel" defaultValue={v("phone", supplier?.phone)} error={fe.phone} optionalLabel={optional} />
        <Field label={labels.email} name="email" type="email" defaultValue={v("email", supplier?.email)} error={fe.email} optionalLabel={optional} className="sm:col-span-2" />
        <label className="flex items-center gap-sm text-body-md sm:col-span-2">
          <input type="checkbox" name="isJobWorker" defaultChecked={state.values ? state.values.isJobWorker === "on" : supplier?.isJobWorker} className="h-5 w-5 accent-kesarix-orange" />
          {labels.jobWorker}
        </label>
        <label className="flex flex-col gap-xs sm:col-span-2">
          <span className="text-label-md text-text-muted">{labels.notes}</span>
          <textarea name="notes" rows={2} maxLength={2000} defaultValue={v("notes", supplier?.notes)} className={inputClass} />
        </label>
      </Card>
      <div className="flex flex-wrap gap-sm">
        <Button type="submit" variant="primary" icon="save" disabled={pending}>{labels.save}</Button>
        {supplier && !supplier.archived && (
          <Button type="submit" name="archived" value="true" disabled={pending}>{labels.archive}</Button>
        )}
      </div>
    </form>
  );
}
