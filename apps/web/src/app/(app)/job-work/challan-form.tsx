"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { formatDay, formatNumber } from "@/lib/format";
import { createChallan } from "@/lib/purchasing/actions";

type ItemOption = { id: string; name: string; unit: string; batchTracked: boolean };
type BatchOption = { itemId: string; locationId: string; batchId: string; batchNo: string; expiryDate: string | null; onHand: number; isExpired: boolean };
type Line = { itemId: string; qty: string; unit: string; batchId: string };

const blank = (): Line => ({ itemId: "", qty: "", unit: "", batchId: "" });

/** JOB-01/02: delivery challan to a job worker; stock moves to the "At job worker" location. */
export function ChallanForm({ workers, godowns, items, batches, initial, today, labels, lineLabels }: {
  workers: { id: string; name: string }[];
  godowns: { id: string; name: string }[];
  items: ItemOption[];
  batches: BatchOption[];
  initial: { supplierId: string };
  today: string;
  labels: Messages["jobWork"];
  lineLabels: { item: string; qty: string; unit: string; remove: string; add: string; batch: string; fefo: string };
}) {
  const [state, action, pending] = useActionState(createChallan, {} as FormState);
  const [from, setFrom] = useState(godowns[0]?.id ?? "");
  const [lines, setLines] = useState<Line[]>([blank()]);
  const byId = new Map(items.map((i) => [i.id, i]));
  const update = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const payload = JSON.stringify(lines.filter((l) => l.itemId).map((l) => ({ item_id: l.itemId, qty: Number(l.qty), unit: l.unit || byId.get(l.itemId)?.unit, batch_id: l.batchId || null })));
  if (workers.length === 0) return <Card className="py-xl text-center text-body-sm text-text-muted">{labels.noWorkers}</Card>;
  return (
    <form action={action} className="flex flex-col gap-md">
      <input type="hidden" name="lines" value={payload} />
      <FormError message={state.error} />
      <Card className="grid gap-md md:grid-cols-3">
        <Field label={labels.worker} name="supplierId" error={state.fieldErrors?.supplierId} className="md:col-span-2">
          <select name="supplierId" defaultValue={state.values?.supplierId ?? initial.supplierId} required className={inputClass}>
            <option value="">—</option>
            {workers.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
        <Field label={labels.from} name="fromLocationId">
          <select name="fromLocationId" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass}>
            {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label={labels.process} name="process" required maxLength={200} defaultValue={state.values?.process} error={state.fieldErrors?.process} className="md:col-span-3" />
        <Field label={labels.sentOn} name="sentOn" type="date" defaultValue={state.values?.sentOn ?? today} max={today} required />
        <Field label={labels.expectedReturn} name="expectedReturnOn" type="date" defaultValue={state.values?.expectedReturnOn} />
        <Field label={labels.vehicle} name="vehicle" maxLength={20} placeholder="GJ-16-AV-7742" defaultValue={state.values?.vehicle} />
        <Field label={labels.chargesRef} name="chargesRef" maxLength={200} defaultValue={state.values?.chargesRef} />
        <Field label={labels.notes} name="notes" maxLength={1000} defaultValue={state.values?.notes} className="md:col-span-2" />
      </Card>
      <Card className="flex flex-col gap-sm">
        <h2 className="text-title-md">{labels.lines}</h2>
        <ul className="flex flex-col gap-sm">
          {lines.map((l, i) => {
            const item = byId.get(l.itemId);
            const options = item?.batchTracked ? batches.filter((b) => b.itemId === l.itemId && b.locationId === from && b.onHand > 0) : [];
            return (
              <li key={i} className="grid grid-cols-[1fr_7rem_5rem_2rem] items-end gap-sm max-sm:grid-cols-2">
                <Field label={lineLabels.item} name={`item-${i}`}>
                  <select aria-label={lineLabels.item} value={l.itemId} onChange={(e) => update(i, { itemId: e.target.value, unit: byId.get(e.target.value)?.unit ?? "", batchId: "" })} className={inputClass}>
                    <option value="">—</option>
                    {items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
                  </select>
                </Field>
                <Field label={lineLabels.qty} name={`qty-${i}`} inputMode="decimal" value={l.qty} onChange={(e) => update(i, { qty: e.target.value })} />
                <Field label={lineLabels.unit} name={`unit-${i}`} value={l.unit} onChange={(e) => update(i, { unit: e.target.value })} maxLength={12} />
                <button type="button" aria-label={lineLabels.remove} onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [blank()])} className="mb-sm text-text-muted hover:text-danger-text">
                  <Icon name="close" className="text-[18px]" />
                </button>
                {item?.batchTracked && (
                  <Field label={lineLabels.batch} name={`batch-${i}`} className="col-span-full" hint={lineLabels.fefo}>
                    <select value={l.batchId} onChange={(e) => update(i, { batchId: e.target.value })} className={inputClass}>
                      <option value="">FEFO</option>
                      {options.map((b) => (
                        <option key={b.batchId} value={b.batchId} disabled={b.isExpired}>
                          {b.batchNo} · {formatNumber(b.onHand)} {item.unit}{b.expiryDate ? ` · ${formatDay(b.expiryDate)}` : ""}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </li>
            );
          })}
        </ul>
        <div><Button icon="add" onClick={() => setLines([...lines, blank()])}>{lineLabels.add}</Button></div>
      </Card>
      <div><Button type="submit" variant="primary" icon="local_shipping" disabled={pending}>{labels.save}</Button></div>
    </form>
  );
}
