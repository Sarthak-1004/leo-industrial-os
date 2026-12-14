"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { TallyUnit } from "@/lib/data/tally";
import { saveTallyUnits, setTallyImportStock } from "../actions";

type Labels = Messages["tally"]["items"];

function Saved({ state }: { state: FormState }) {
  return state.ok && state.message ? <p role="status" className="text-label-md text-success-text">{state.message}</p> : null;
}

export function UnitMapForm({ units, companyUnits, labels }: { units: TallyUnit[]; companyUnits: string[]; labels: Labels }) {
  const [state, action, pending] = useActionState(saveTallyUnits, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <table className="w-full border-collapse text-left text-body-sm">
        <thead className="border-b border-border text-label-md text-text-muted">
          <tr>
            <th className="py-sm pr-md">{labels.colTallyUnit}</th>
            <th className="py-sm pr-md">{labels.colLeoUnit}</th>
            <th className="py-sm text-right">{labels.colItems}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {units.map((u) => (
            <tr key={u.tallyUnit}>
              <td className="py-xs pr-md font-mono text-mono-sm">{u.tallyUnit}</td>
              <td className="py-xs pr-md">
                <select name={`unit:${u.tallyUnit}`} defaultValue={u.unit ?? ""} aria-label={u.tallyUnit} aria-invalid={!u.mapped} className={`${inputClass} max-w-48`}>
                  <option value="">{labels.notMapped}</option>
                  {companyUnits.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </td>
              <td className="py-xs text-right tabular-nums">{u.items}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <FormError message={state.error} />
      <Saved state={state} />
      <Button type="submit" variant="primary" disabled={pending} className="self-start">{labels.saveUnits}</Button>
    </form>
  );
}

export function ImportStockForm({ on, labels }: { on: boolean; labels: Labels }) {
  const [state, action, pending] = useActionState(setTallyImportStock, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <label className="flex items-start gap-sm">
        <input type="checkbox" name="on" defaultChecked={on} className="mt-1 h-4 w-4" />
        <span className="flex flex-col">
          <span className="text-body-md">{labels.importStock}</span>
          <span className="text-label-md text-text-muted">{labels.importStockHint}</span>
        </span>
      </label>
      <FormError message={state.error} />
      <Saved state={state} />
      <Button type="submit" disabled={pending} className="self-start">{labels.save}</Button>
    </form>
  );
}
