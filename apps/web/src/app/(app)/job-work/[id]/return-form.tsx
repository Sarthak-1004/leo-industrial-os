"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { formatNumber } from "@/lib/format";
import { recordChallanReturn } from "@/lib/purchasing/actions";

type Line = { id: string; itemId: string; itemName: string; baseUnit: string; pending: number };
type ItemOption = { id: string; name: string; unit: string; batchTracked: boolean };

/**
 * JOB-03: material comes back. "Consumed" is the input used up (in the input's base unit);
 * the item received back can be the same item or a processed one, in any unit.
 */
export function ReturnForm({ challanId, lines, items, godowns, today, labels, batchLabels, receivedOnLabel }: {
  challanId: string;
  lines: Line[];
  items: ItemOption[];
  godowns: { id: string; name: string }[];
  today: string;
  labels: Messages["jobWork"];
  batchLabels: Messages["batches"];
  receivedOnLabel: string;
}) {
  const [state, action, pending] = useActionState(recordChallanReturn, {} as FormState);
  const [out, setOut] = useState<Record<string, string>>(Object.fromEntries(lines.map((l) => [l.id, l.itemId])));
  const byId = new Map(items.map((i) => [i.id, i]));
  if (state.ok) return <p role="status" className="text-label-md text-success-text">✓ {labels.saveReturn}</p>;
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="challanId" value={challanId} />
      <ul className="flex flex-col gap-md">
        {lines.map((l) => {
          const outItem = byId.get(out[l.id]);
          return (
            <li key={l.id} className="flex flex-col gap-xs border-b border-border pb-sm last:border-0">
              <p className="text-body-sm font-medium">{l.itemName} <span className="text-label-md font-normal text-text-muted">· {labels.cols.pending} {formatNumber(l.pending)} {l.baseUnit}</span></p>
              <div className="grid grid-cols-2 gap-xs">
                <Field label={fill(labels.consumed, { unit: l.baseUnit })} name={`consumed:${l.id}`} inputMode="decimal" defaultValue="" />
                <Field label={fill(labels.scrap, { unit: l.baseUnit })} name={`scrap:${l.id}`} inputMode="decimal" defaultValue="" />
                <Field label={labels.output} name={`outItem:${l.id}`} className="col-span-2">
                  <select name={`outItem:${l.id}`} value={out[l.id]} onChange={(e) => setOut({ ...out, [l.id]: e.target.value })} className={inputClass}>
                    {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
                  </select>
                </Field>
                <Field label={labels.outputQty} name={`outQty:${l.id}`} inputMode="decimal" />
                <Field label={labels.outputUnit} name={`outUnit:${l.id}`} defaultValue={outItem?.unit ?? l.baseUnit} key={`${l.id}-${outItem?.id}`} maxLength={12} />
                {outItem?.batchTracked && (
                  <>
                    <Field label={batchLabels.batch} name={`outBatch:${l.id}`} maxLength={40} />
                    <Field label={batchLabels.expiry} name={`outExpiry:${l.id}`} type="date" />
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="grid grid-cols-2 gap-sm">
        <Field label={receivedOnLabel} name="receivedOn" type="date" defaultValue={today} max={today} />
        <Field label={labels.toGodown} name="toLocationId">
          <select name="toLocationId" className={inputClass}>
            {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label={labels.notes} name="notes" maxLength={1000} className="col-span-2" />
      </div>
      <FormError message={state.error} />
      <div><Button type="submit" variant="primary" icon="assignment_return" disabled={pending}>{labels.saveReturn}</Button></div>
    </form>
  );
}
