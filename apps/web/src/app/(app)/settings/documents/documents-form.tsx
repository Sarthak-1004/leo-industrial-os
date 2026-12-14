"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { DocumentSettings } from "@/lib/data/settings";
import { saveDocumentSettings } from "../actions";

/** PLAT-05: GST display on documents, the company's units and default PO terms. */
export function DocumentsForm({ settings, labels }: { settings: DocumentSettings; labels: Messages["documents"] }) {
  const [state, action, pending] = useActionState(saveDocumentSettings, {} as FormState);
  const fe = state.fieldErrors ?? {};
  const v = (k: string, d: string) => state.values?.[k] ?? d;
  return (
    <form action={action} className="grid max-w-3xl gap-md">
      <fieldset className="flex flex-col gap-xs">
        <legend className="pb-xs text-label-md text-text-muted">{labels.taxDisplay}</legend>
        {(["detailed", "summary"] as const).map((option) => (
          <label key={option} className="flex items-center gap-sm text-body-sm">
            <input type="radio" name="taxDisplay" value={option} defaultChecked={v("taxDisplay", settings.taxDisplay) === option} />
            {option === "detailed" ? labels.taxDetailed : labels.taxSummary}
          </label>
        ))}
      </fieldset>
      <Field label={labels.units} name="units" defaultValue={v("units", settings.units.join(", "))} hint={labels.unitsHint} error={fe.units} maxLength={400} />
      <label className="flex flex-col gap-xs">
        <span className="text-label-md text-text-muted">{labels.poTerms}</span>
        <textarea name="poTerms" rows={4} maxLength={2000} defaultValue={v("poTerms", settings.poTerms ?? "")} className={inputClass} />
        <span className="text-label-md text-text-muted">{labels.poTermsHint}</span>
      </label>
      <div className="flex items-center gap-sm">
        <Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button>
        <FormError message={state.error} />
        {state.ok && state.message && <span role="status" className="text-label-md text-success-text">{state.message}</span>}
      </div>
    </form>
  );
}
