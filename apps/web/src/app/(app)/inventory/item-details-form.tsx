"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { ItemDetails } from "@/lib/data/intelligence";
import { saveItemDetails } from "@/lib/intelligence/actions";

/** Barcode (camera scan), supplier lead time (reorder suggestions) and Tally name (write-back). */
export function ItemDetailsForm({ itemId, details, labels }: { itemId: string; details: ItemDetails; labels: Messages["itemDetails"] }) {
  const [state, action, pending] = useActionState(saveItemDetails, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="itemId" value={itemId} />
      <Field label={labels.barcode} name="barcode" defaultValue={details.barcode ?? ""} maxLength={64} error={state.fieldErrors?.barcode} className="font-mono" />
      <Field label={labels.leadTime} name="leadTime" inputMode="numeric" defaultValue={String(details.leadTimeDays)} error={state.fieldErrors?.leadTime} />
      <Field label={labels.tallyName} name="tallyName" defaultValue={details.tallyName ?? ""} maxLength={200} />
      <FormError message={state.error} />
      <div className="flex items-center gap-sm">
        <Button type="submit" disabled={pending}>{labels.save}</Button>
        {state.ok && <span role="status" className="text-label-md text-success-text">{state.message}</span>}
      </div>
    </form>
  );
}
