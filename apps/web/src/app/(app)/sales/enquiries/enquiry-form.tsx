"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { createEnquiry } from "@/lib/sales/actions";

const SOURCES = ["phone", "whatsapp", "email", "walk_in", "website", "referral", "visit", "other"] as const;

/** ENQ-01: one form for existing customers and new prospects. */
export function EnquiryForm({ customers, members, me, tomorrow, labels, sources, optional }: {
  customers: { id: string; name: string }[];
  members: { userId: string; name: string }[];
  me: string;
  tomorrow: string;
  labels: Messages["sales"]["enquiries"];
  sources: Messages["sales"]["sources"];
  optional: string;
}) {
  const [state, action, pending] = useActionState(createEnquiry, {} as FormState);
  const [mode, setMode] = useState<"customer" | "prospect">((state.values?.mode as "prospect") ?? "customer");
  const fe = state.fieldErrors ?? {};
  const v = (k: string, d = "") => state.values?.[k] ?? d;
  const chip = "cursor-pointer rounded-md border border-border px-md py-sm text-label-lg has-checked:border-kesarix-orange has-checked:bg-kesarix-orange-tint";

  return (
    <form action={action} className="flex max-w-3xl flex-col gap-md">
      <FormError message={state.error} />
      <Card className="flex flex-col gap-md">
        <div className="flex flex-wrap gap-sm" role="radiogroup">
          <label className={chip}>
            <input type="radio" name="mode" value="customer" checked={mode === "customer"} onChange={() => setMode("customer")} className="sr-only" />
            {labels.existingCustomer}
          </label>
          <label className={chip}>
            <input type="radio" name="mode" value="prospect" checked={mode === "prospect"} onChange={() => setMode("prospect")} className="sr-only" />
            {labels.prospect}
          </label>
        </div>
        {mode === "customer" ? (
          <Field label={labels.customer} name="customerId" error={fe.customerId}>
            <select name="customerId" defaultValue={v("customerId")} className={inputClass} required>
              <option value="">{labels.selectCustomer}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        ) : (
          <div className="grid gap-md md:grid-cols-2">
            <Field label={labels.prospectName} name="prospectName" defaultValue={v("prospectName")} required error={fe.prospectName} />
            <Field label={labels.prospectPhone} name="prospectPhone" type="tel" optionalLabel={optional} defaultValue={v("prospectPhone")} error={fe.prospectPhone} />
          </div>
        )}
        <div className="grid gap-md md:grid-cols-2">
          <Field label={labels.source} name="source">
            <select name="source" defaultValue={v("source", "phone")} className={inputClass}>
              {SOURCES.map((s) => <option key={s} value={s}>{sources[s]}</option>)}
            </select>
          </Field>
          <Field label={labels.owner} name="ownerId">
            <select name="ownerId" defaultValue={v("ownerId", me)} className={inputClass}>
              {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </select>
          </Field>
        </div>
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{labels.requirement}</span>
          <textarea name="requirement" required rows={3} maxLength={2000} defaultValue={v("requirement")} className={inputClass} aria-invalid={Boolean(fe.requirement)} />
          <span className="text-label-md text-text-muted">{labels.requirementHint}</span>
        </label>
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{labels.items} <span className="font-normal">({optional})</span></span>
          <textarea name="items" rows={3} defaultValue={v("items")} className={inputClass} placeholder="Caustic Soda Flakes 98% – 10 MT" />
        </label>
        <div className="grid gap-md md:grid-cols-2">
          <Field label={labels.expectedValue} name="expectedValue" inputMode="decimal" optionalLabel={optional} defaultValue={v("expectedValue")} error={fe.expectedValue} />
          <Field label={labels.nextFollowUp} name="nextFollowUpOn" type="date" required defaultValue={v("nextFollowUpOn", tomorrow)} error={fe.nextFollowUpOn} />
        </div>
      </Card>
      <div>
        <Button type="submit" variant="primary" disabled={pending}>{labels.create}</Button>
      </div>
    </form>
  );
}
