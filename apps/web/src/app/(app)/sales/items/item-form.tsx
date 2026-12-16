"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { Item } from "@/lib/data/sales";
import { saveItem } from "@/lib/sales/actions";
import { GST_RATES } from "@/lib/sales/pricing";

export function ItemForm({ item, labels, cancel, editLabel, units = [], categories = [] }: { item?: Item; labels: Messages["sales"]["items"] & { category?: string; minStock?: string }; cancel: string; editLabel?: string; units?: string[]; categories?: string[] }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return <Button icon={item ? "edit" : "add"} variant={item ? "ghost" : "primary"} onClick={() => setOpen(true)}>{item ? (editLabel ?? "") : labels.new}</Button>;
  }
  return <Form item={item} labels={labels} cancel={cancel} units={units} categories={categories} onDone={() => setOpen(false)} />;
}

function Form({ item, labels, cancel, units, categories, onDone }: { item?: Item; labels: Messages["sales"]["items"] & { category?: string; minStock?: string }; cancel: string; units: string[]; categories: string[]; onDone: () => void }) {
  const [state, action, pending] = useActionState(async (prev: FormState, f: FormData) => {
    const r = await saveItem(prev, f);
    if (r.ok) onDone();
    return r;
  }, {} as FormState);
  const v = (k: string, d: string) => state.values?.[k] ?? d;
  return (
    <form action={action} className="grid w-full gap-sm rounded-md border border-border bg-surface p-md md:grid-cols-6">
      {item && <input type="hidden" name="itemId" value={item.id} />}
      <Field label={labels.name} name="name" required defaultValue={v("name", item?.name ?? "")} className="md:col-span-2" />
      <Field label={labels.sku} name="sku" defaultValue={v("sku", item?.sku ?? "")} maxLength={40} />
      {/* PLAT-05: the company's units are suggested; any other unit can still be typed. */}
      <Field label={labels.unit} name="unit" defaultValue={v("unit", item?.unit ?? units[0] ?? "kg")} maxLength={12} list={`units-${item?.id ?? "new"}`} />
      <datalist id={`units-${item?.id ?? "new"}`}>{units.map((u) => <option key={u} value={u} />)}</datalist>
      <Field label={labels.hsn} name="hsn" inputMode="numeric" defaultValue={v("hsn", item?.hsn ?? "")} error={state.fieldErrors?.hsn} />
      <Field label={labels.gst} name="gst">
        <select name="gst" defaultValue={v("gst", String(item?.gstRate ?? 18))} className={inputClass}>
          {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
        </select>
      </Field>
      <Field label={labels.rate} name="rate" inputMode="decimal" defaultValue={v("rate", item?.defaultRate !== null && item?.defaultRate !== undefined ? String(item.defaultRate / 100) : "")} error={state.fieldErrors?.rate} />
      {/* The vertical pack suggests categories; any other can be typed. */}
      <Field label={labels.category ?? "Category"} name="category" defaultValue={v("category", item?.category ?? "")} maxLength={80} list={`categories-${item?.id ?? "new"}`} />
      <datalist id={`categories-${item?.id ?? "new"}`}>{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <Field label={labels.minStock ?? "Min stock"} name="minStock" inputMode="decimal" defaultValue={v("minStock", item?.minStock !== null && item?.minStock !== undefined ? String(item.minStock) : "")} />
      <div className="flex items-end gap-sm md:col-span-4">
        <Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button>
        {item && <Button type="submit" name="archived" value="true" variant="ghost" disabled={pending}>{labels.archive}</Button>}
        <Button variant="ghost" onClick={onDone}>{cancel}</Button>
        <FormError message={state.error} />
      </div>
    </form>
  );
}
