"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import type { FormState } from "@/lib/auth/actions";
import { saveCollectionTarget } from "@/lib/reports/actions";

/** COL-12: owners/admins set the monthly collection target. */
export function TargetForm({ rupees, labels }: { rupees: string; labels: { target: string; hint: string; save: string } }) {
  const [state, action, pending] = useActionState(saveCollectionTarget, {} as FormState);
  return (
    <form action={action} className="flex flex-wrap items-end gap-sm print:hidden">
      <Field label={labels.target} name="target" defaultValue={rupees} inputMode="decimal" hint={labels.hint} className="w-56" />
      <Button type="submit" disabled={pending}>{labels.save}</Button>
      {state.ok && state.message && <p role="status" className="text-label-md text-success-text">{state.message}</p>}
      <FormError message={state.error} />
    </form>
  );
}
