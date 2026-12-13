"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { FormState } from "@/lib/auth/actions";
import { updateCompany } from "./actions";

type Values = {
  name: string;
  legalName: string;
  gstin: string;
  address: string;
  udyamNumber: string;
  msmeCategory: string;
  defaultLocale: string;
};

export type CompanyLabels = {
  name: string;
  legalName: string;
  gstin: string;
  address: string;
  udyam: string;
  msmeCategory: string;
  msmeNone: string;
  micro: string;
  small: string;
  medium: string;
  defaultLanguage: string;
  optional: string;
  save: string;
};

export function CompanyForm({ values, labels, readOnly }: { values: Values; labels: CompanyLabels; readOnly: boolean }) {
  const [state, action, pending] = useActionState(updateCompany, {} as FormState);
  const fe = state.fieldErrors ?? {};
  // After a failed save, show what was typed rather than the stored values.
  const v = (name: keyof Values) => state.values?.[name] ?? values[name];

  return (
    <Card>
      <form action={action} className="grid max-w-3xl gap-md md:grid-cols-2">
        <fieldset disabled={readOnly} className="contents">
          <div className="md:col-span-2">
            <FormError message={state.error} />
            {state.ok && state.message && (
              <p role="status" className="rounded-md bg-success-tint px-md py-sm text-label-md text-success-text">
                {state.message}
              </p>
            )}
          </div>
          <Field label={labels.name} name="name" defaultValue={v("name")} required maxLength={120} error={fe.name} />
          <Field
            label={labels.legalName}
            name="legalName"
            defaultValue={v("legalName")}
            optionalLabel={labels.optional}
            maxLength={200}
          />
          <Field
            label={labels.gstin}
            name="gstin"
            defaultValue={v("gstin")}
            optionalLabel={labels.optional}
            maxLength={15}
            autoCapitalize="characters"
            error={fe.gstin}
          />
          <Field
            label={labels.udyam}
            name="udyamNumber"
            defaultValue={v("udyamNumber")}
            optionalLabel={labels.optional}
            placeholder="UDYAM-GJ-01-1234567"
            maxLength={19}
            autoCapitalize="characters"
            error={fe.udyamNumber}
          />
          <Field label={labels.msmeCategory} name="msmeCategory">
            <select name="msmeCategory" defaultValue={v("msmeCategory")} className={inputClass}>
              <option value="">{labels.msmeNone}</option>
              <option value="micro">{labels.micro}</option>
              <option value="small">{labels.small}</option>
              <option value="medium">{labels.medium}</option>
            </select>
          </Field>
          <Field label={labels.defaultLanguage} name="defaultLocale">
            <select name="defaultLocale" defaultValue={v("defaultLocale")} className={inputClass}>
              <option value="en">English</option>
              <option value="gu">ગુજરાતી</option>
              <option value="hi">हिंदी</option>
            </select>
          </Field>
          <Field
            label={labels.address}
            name="address"
            defaultValue={v("address")}
            optionalLabel={labels.optional}
            maxLength={500}
            className="md:col-span-2"
          />
          {!readOnly && (
            <div className="md:col-span-2">
              <Button type="submit" variant="primary" disabled={pending}>
                {labels.save}
              </Button>
            </div>
          )}
        </fieldset>
      </form>
    </Card>
  );
}
