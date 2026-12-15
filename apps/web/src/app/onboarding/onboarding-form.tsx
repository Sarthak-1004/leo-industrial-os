"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { createCompany, type FormState } from "@/lib/auth/actions";

export type OnboardingLabels = {
  yourName: string;
  name: string;
  legalName: string;
  gstin: string;
  address: string;
  defaultLanguage: string;
  optional: string;
  create: string;
  pack: string;
  packs: { value: string; label: string }[];
};

export function OnboardingForm({ labels, defaultLocale }: { labels: OnboardingLabels; defaultLocale: string }) {
  const [state, action, pending] = useActionState(createCompany, {} as FormState);
  const fe = state.fieldErrors ?? {};
  const v = (name: string, fallback = "") => state.values?.[name] ?? fallback;

  return (
    <form action={action} className="flex flex-col gap-md">
      <FormError message={state.error} />
      <Field label={labels.yourName} name="displayName" autoComplete="name" maxLength={120} defaultValue={v("displayName")} />
      <Field label={labels.name} name="name" required minLength={2} maxLength={120} error={fe.name} defaultValue={v("name")} />
      <Field label={labels.legalName} name="legalName" optionalLabel={labels.optional} maxLength={200} defaultValue={v("legalName")} />
      <Field
        label={labels.gstin}
        name="gstin"
        optionalLabel={labels.optional}
        maxLength={15}
        autoCapitalize="characters"
        placeholder="24ABCDE1234F1Z5"
        error={fe.gstin}
        defaultValue={v("gstin")}
      />
      <Field label={labels.address} name="address" optionalLabel={labels.optional} maxLength={500} defaultValue={v("address")} />
      <Field label={labels.defaultLanguage} name="defaultLocale">
        <select name="defaultLocale" defaultValue={v("defaultLocale", defaultLocale)} className={inputClass}>
          <option value="en">English</option>
          <option value="gu">ગુજરાતી</option>
          <option value="hi">हिंदी</option>
        </select>
      </Field>
      <Field label={labels.pack} name="pack">
        <select name="pack" defaultValue={v("pack", "general")} className={inputClass}>
          {labels.packs.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
      </Field>
      <Button type="submit" variant="primary" className="min-h-12" disabled={pending}>
        {labels.create}
      </Button>
    </form>
  );
}
