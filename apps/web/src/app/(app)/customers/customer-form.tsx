"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { GstinFetch } from "@/components/ui/gstin-fetch";
import { CardScan } from "@/components/ui/card-scan";
import type { Messages } from "@/i18n/messages/en";
import type { Customer, Member } from "@/lib/data/types";
import { createCustomer, type CustomerFormState, updateCustomer } from "./actions";

const rupees = (paise: number | null) => (paise === null ? "" : String(paise / 100));

export function CustomerForm({
  customer,
  members,
  labels,
  optional,
  defaultLocale,
  gstLabels,
  cardLabels,
}: {
  customer?: Customer;
  members: Member[];
  labels: Messages["customers"]["form"];
  optional: string;
  defaultLocale: string;
  /** CRM-06: offers "Fetch details" from the GSTIN. */
  gstLabels?: { fetch: string; fetched: string };
  /** CRM-08: offered on new customers. */
  cardLabels?: { scan: string; reading: string; filled: string };
}) {
  const editing = Boolean(customer);
  const [state, action, pending] = useActionState(editing ? updateCustomer : createCustomer, {} as CustomerFormState);
  const confirmRef = useRef<HTMLInputElement>(null);
  const fe = state.fieldErrors ?? {};
  // After a failed attempt React resets the form; show what was typed, not the original values.
  const v = (name: string, fallback: string | number | null | undefined) => state.values?.[name] ?? (fallback ?? "");
  const section = "flex flex-col gap-md";
  const heading = "text-title-md";

  return (
    <form action={action} className="flex max-w-4xl flex-col gap-md">
      {customer && <input type="hidden" name="customerId" value={customer.id} />}
      <input ref={confirmRef} type="hidden" name="confirmDuplicates" value="" />
      <FormError message={state.error} />

      {state.duplicates && state.duplicates.length > 0 && (
        <div role="alert" className="flex flex-col gap-sm rounded-md border border-warning bg-warning-tint p-md text-warning-text">
          <p className="text-label-lg">{labels.duplicatesTitle}</p>
          <ul className="list-disc pl-lg text-body-sm">
            {state.duplicates.map((d) => (
              <li key={d.id}>
                <Link href={`/customers/${d.id}`} className="font-medium underline" target="_blank">
                  {d.name}
                </Link>{" "}
                ({labels.duplicateReason[d.reason]})
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="submit"
              disabled={pending}
              onClick={() => {
                if (confirmRef.current) confirmRef.current.value = "yes";
              }}
            >
              {labels.createAnyway}
            </Button>
          </div>
        </div>
      )}

      <Card className={section}>
        <h2 className={heading}>{labels.sectionCompany}</h2>
        {cardLabels && !customer && <CardScan labels={cardLabels} />}
        <div className="grid gap-md md:grid-cols-2">
          <Field label={labels.name} name="name" defaultValue={v("name", customer?.name)} required maxLength={200} error={fe.name} className="md:col-span-2" />
          <Field label={labels.code} name="code" defaultValue={v("code", customer?.code)} optionalLabel={optional} maxLength={40} error={fe.code} />
          <Field label="GSTIN" name="gstin" defaultValue={v("gstin", customer?.gstin)} optionalLabel={optional} maxLength={15} autoCapitalize="characters" error={fe.gstin}
            hint={gstLabels && <GstinFetch fields={{ name: "name", city: "city", address: "billingAddress" }} labels={gstLabels} />} />
          <Field label={labels.city} name="city" defaultValue={v("city", customer?.city)} optionalLabel={optional} maxLength={80} />
          <Field label={labels.language} name="preferredLocale">
            <select name="preferredLocale" defaultValue={v("preferredLocale", customer?.preferredLocale ?? defaultLocale)} className={inputClass}>
              <option value="gu">ગુજરાતી</option>
              <option value="hi">हिंदी</option>
              <option value="en">English</option>
            </select>
          </Field>
          <Field label={labels.billingAddress} name="billingAddress" defaultValue={v("billingAddress", customer?.billingAddress)} optionalLabel={optional} maxLength={500} className="md:col-span-2" />
          <Field label={labels.shippingAddress} name="shippingAddress" defaultValue={v("shippingAddress", customer?.shippingAddress)} optionalLabel={optional} maxLength={500} className="md:col-span-2" />
        </div>
      </Card>

      <Card className={section}>
        <h2 className={heading}>{labels.sectionTerms}</h2>
        <div className="grid gap-md md:grid-cols-2">
          <Field label={labels.paymentTerms} name="paymentTermsDays" type="number" inputMode="numeric" min={0} max={365} defaultValue={v("paymentTermsDays", customer?.paymentTermsDays ?? 30)} error={fe.paymentTermsDays} />
          <Field label={labels.creditLimit} name="creditLimit" inputMode="decimal" defaultValue={v("creditLimit", rupees(customer?.creditLimit ?? null))} optionalLabel={optional} placeholder="5,00,000" error={fe.creditLimit} />
          <Field label={labels.msmeDays} name="msmeAgreementDays" type="number" inputMode="numeric" min={1} max={45} defaultValue={v("msmeAgreementDays", customer?.msmeAgreementDays)} optionalLabel={optional} hint={labels.msmeDaysHint} error={fe.msmeAgreementDays} />
          <Field label={labels.collector} name="collectorId">
            <select name="collectorId" defaultValue={v("collectorId", customer?.collectorId)} className={inputClass}>
              <option value="">{labels.noCollector}</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <label className="flex flex-col gap-xs md:col-span-2">
            <span className="text-label-md text-text-muted">
              {labels.notes} <span className="font-normal">({optional})</span>
            </span>
            <textarea name="notes" defaultValue={v("notes", customer?.notes)} maxLength={2000} rows={3} className={inputClass} />
          </label>
        </div>
      </Card>

      {!editing && (
        <Card className={section}>
          <h2 className={heading}>{labels.sectionContact}</h2>
          <div className="grid gap-md md:grid-cols-2">
            <Field label={labels.contactName} name="contactName" defaultValue={v("contactName", "")} optionalLabel={optional} maxLength={120} />
            <Field label={labels.designation} name="designation" defaultValue={v("designation", "")} optionalLabel={optional} maxLength={80} />
            <Field label={labels.phone} name="phone" defaultValue={v("phone", "")} type="tel" inputMode="tel" optionalLabel={optional} placeholder="98250 12345" error={fe.phone} />
            <Field label={labels.email} name="email" defaultValue={v("email", "")} type="email" optionalLabel={optional} error={fe.email} />
            <label className="flex items-start gap-sm text-body-sm md:col-span-2">
              <input type="checkbox" name="whatsappOptIn" defaultChecked={state.values?.whatsappOptIn === "on"} className="mt-1" />
              {labels.whatsappOptIn}
            </label>
          </div>
        </Card>
      )}

      <div>
        <Button
          type="submit"
          variant="primary"
          disabled={pending}
          className="min-h-11"
          onClick={() => {
            if (confirmRef.current) confirmRef.current.value = "";
          }}
        >
          {editing ? labels.save : labels.create}
        </Button>
      </div>
    </form>
  );
}
