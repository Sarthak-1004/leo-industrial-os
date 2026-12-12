"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { recordMovement, saveItemUnit, setBatchTracking, transferStock } from "@/lib/inventory/actions";
import { formatDay, formatNumber } from "@/lib/format";

const TYPES = ["receipt", "issue", "adjustment", "opening"] as const;

/** INV-03 stock entry, in any configured unit (converted to the base unit by the database). */
type Godown = { id: string; name: string };
export type BatchChoice = { batchId: string; batchNo: string; locationId: string; expiryDate: string | null; onHand: number; isExpired: boolean };

function BatchSelect({ batches, locationId, base, labels }: { batches: BatchChoice[]; locationId: string; base: string; labels: Messages["batches"] }) {
  const options = batches.filter((b) => b.locationId === locationId && b.onHand > 0);
  return (
    <Field label={labels.batch} name="batchId" hint={labels.fefo}>
      <select name="batchId" className={inputClass} defaultValue="">
        <option value="">FEFO</option>
        {options.map((b) => (
          <option key={b.batchId} value={b.batchId} disabled={b.isExpired}>
            {b.batchNo} · {formatNumber(b.onHand)} {base}{b.expiryDate ? ` · ${formatDay(b.expiryDate)}` : ""}{b.isExpired ? ` (${labels.expired})` : ""}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function MovementForm({ itemId, units, base, godowns, batchTracked, batches, labels, batchLabels }: {
  itemId: string;
  units: string[];
  base: string;
  godowns: Godown[];
  batchTracked: boolean;
  batches: BatchChoice[];
  labels: Messages["inventory"];
  batchLabels: Messages["batches"];
}) {
  const [state, action, pending] = useActionState(recordMovement, {} as FormState);
  const [type, setType] = useState<(typeof TYPES)[number]>("receipt");
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [location, setLocation] = useState(godowns[0]?.id ?? "");
  const inflow = type === "receipt" || type === "opening" || (type === "adjustment" && direction === "in");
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
              <input type="radio" name="direction" value={d} checked={direction === d} onChange={() => setDirection(d)} className="sr-only" />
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
      {godowns.length > 1 && (
        <Field label={batchLabels.godown} name="locationId">
          <select name="locationId" value={location} onChange={(e) => setLocation(e.target.value)} className={inputClass}>
            {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
      )}
      {batchTracked && inflow && (
        <div className="grid grid-cols-3 gap-sm">
          <Field label={batchLabels.batch} name="batchNo" required maxLength={40} />
          <Field label={batchLabels.mfg} name="mfgDate" type="date" />
          <Field label={batchLabels.expiry} name="expiryDate" type="date" />
        </div>
      )}
      {batchTracked && !inflow && <BatchSelect batches={batches} locationId={location} base={base} labels={batchLabels} />}
      <Field label={labels.reason} name="reason" maxLength={500} required={type === "issue" || type === "adjustment"} hint={labels.reasonHint} />
      <FormError message={state.error} />
      {state.ok && <p role="status" className="text-label-md text-success-text">{state.message}</p>}
      <div><Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button></div>
    </form>
  );
}

/** INV-08: move stock from one godown to another (paired entries in one transaction). */
export function TransferForm({ itemId, units, base, godowns, batchTracked, batches, labels, batchLabels, qtyLabels }: {
  itemId: string;
  units: string[];
  base: string;
  godowns: Godown[];
  batchTracked: boolean;
  batches: BatchChoice[];
  labels: Messages["transfer"];
  batchLabels: Messages["batches"];
  qtyLabels: { qty: string; unit: string };
}) {
  const [state, action, pending] = useActionState(transferStock, {} as FormState);
  const [from, setFrom] = useState(godowns[0]?.id ?? "");
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="itemId" value={itemId} />
      <div className="grid grid-cols-2 gap-sm">
        <Field label={labels.from} name="fromId">
          <select name="fromId" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass}>
            {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label={labels.to} name="toId">
          <select name="toId" defaultValue={godowns.find((g) => g.id !== from)?.id} className={inputClass}>
            {godowns.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </Field>
        <Field label={qtyLabels.qty} name="qty" inputMode="decimal" required />
        <Field label={qtyLabels.unit} name="unit">
          <select name="unit" defaultValue={base} className={inputClass}>
            {[base, ...units].map((u) => <option key={u} value={u}>{u}</option>)}
          </select>
        </Field>
      </div>
      {batchTracked && <BatchSelect batches={batches} locationId={from} base={base} labels={batchLabels} />}
      <FormError message={state.error} />
      {state.ok && <p role="status" className="text-label-md text-success-text">{state.message}</p>}
      <div><Button type="submit" icon="swap_horiz" disabled={pending}>{labels.save}</Button></div>
    </form>
  );
}

/** INV-09: batch tracking on/off (the database refuses once stock exists). */
export function BatchTrackingToggle({ itemId, tracked, locked, labels }: { itemId: string; tracked: boolean; locked: boolean; labels: Messages["batches"] }) {
  const [state, action, pending] = useActionState(setBatchTracking, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-xs">
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="tracked" value={tracked ? "no" : "yes"} />
      <label className="flex items-center gap-sm text-body-sm">
        <input type="checkbox" checked={tracked} readOnly disabled className="h-5 w-5 accent-kesarix-orange" />
        {labels.tracked}
      </label>
      {!locked && <div><Button type="submit" disabled={pending}>{tracked ? "✕" : "✓"} {labels.tracked}</Button></div>}
      <p className="text-label-md text-text-muted">{labels.trackedHint}</p>
      <FormError message={state.error} />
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
