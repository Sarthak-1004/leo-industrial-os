"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { recordMovement, saveItemUnit } from "@/lib/inventory/actions";

const TYPES = ["receipt", "issue", "adjustment", "opening"] as const;

/** INV-03 stock entry, in any configured unit (converted to the base unit by the database). */
export function MovementForm({ itemId, units, base, labels }: { itemId: string; units: string[]; base: string; labels: Messages["inventory"] }) {
  const [state, action, pending] = useActionState(recordMovement, {} as FormState);
  const [type, setType] = useState<(typeof TYPES)[number]>("receipt");
  const chip = "cursor-pointer rounded-md border border-border px-sm py-xs text-label-lg has-checked:border-kesarix-orange has-checked:bg-kesarix-orange-tint";
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="itemId" value={itemId} />
      <fieldset className="flex flex-wrap gap-sm">
        <legend className="sr-only">{labels.type}</legend>
        {TYPES.map((tp) => (
          <label key={tp} className={chip}>
            <input type="radio" name="type" value={tp} checked={type === tp} onChange={() => setType(tp)} className="sr-only" />
            {labels.types[tp]}
          </label>
        ))}
      </fieldset>
      {type === "adjustment" && (
        <fieldset className="flex gap-sm">
          <legend className="sr-only">{labels.direction}</legend>
          {(["in", "out"] as const).map((d) => (
            <label key={d} className={chip}>
              <input type="radio" name="direction" value={d} defaultChecked={d === "in"} className="sr-only" />
              {labels[d]}
            </label>
          ))}
        </fieldset>
      )}
      <div className="grid grid-cols-2 gap-sm">
        <Field label={labels.qty} name="qty" inputMode="decimal" required />
        <Field label={labels.unit} name="unit">
          <select name="unit" defaultValue={base} className={inputClass}>
            {[base, ...units].map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </Field>
      </div>
      <Field label={labels.reason} name="reason" maxLength={500} required={type === "issue" || type === "adjustment"} hint={labels.reasonHint} />
      <FormError message={state.error} />
      {state.ok && <p role="status" className="text-label-md text-success-text">{state.message}</p>}
      <div><Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button></div>
    </form>
  );
}

export function UnitEditor({ itemId, base, units, labels }: { itemId: string; base: string; units: { unit: string; factor: number }[]; labels: Messages["inventory"] }) {
  const [state, action, pending] = useActionState(saveItemUnit, {} as FormState);
  return (
    <div className="flex flex-col gap-sm">
      <p className="text-label-md text-text-muted">{fill(labels.unitsHint, { base })}</p>
      <ul className="flex flex-col gap-xs">
        {units.map((u) => (
          <li key={u.unit} className="flex items-center justify-between gap-sm text-body-sm">
            {fill(labels.unitRow, { unit: u.unit, factor: u.factor, base })}
            <form action={action}>
              <input type="hidden" name="itemId" value={itemId} />
              <input type="hidden" name="unit" value={u.unit} />
              <input type="hidden" name="remove" value="yes" />
              <button type="submit" disabled={pending} className="text-label-md text-text-muted hover:text-danger-text">{labels.remove}</button>
            </form>
          </li>
        ))}
      </ul>
      <form action={action} className="flex flex-wrap items-end gap-sm">
        <input type="hidden" name="itemId" value={itemId} />
        <Field label={labels.unit} name="unit" maxLength={12} required className="w-28" />
        <Field label={fill(labels.factor, { base })} name="factor" inputMode="decimal" required className="w-36" />
        <Button type="submit" disabled={pending}>{labels.addUnit}</Button>
      </form>
      <FormError message={state.error} />
    </div>
  );
}
