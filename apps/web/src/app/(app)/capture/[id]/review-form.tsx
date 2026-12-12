"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { confirmDraft, discardDraft, rateDraft } from "@/lib/capture/actions";

type Kind = "enquiry" | "promise" | "note";

/** AI-01: every field is editable and nothing is saved until "Confirm and save". */
export function ReviewForm({ draft, customers, suggested, labels }: {
  draft: { id: string; kind: string; customerId: string | null; extracted: Record<string, unknown> };
  customers: { id: string; name: string }[];
  suggested: { id: string; name: string; score: number }[];
  labels: Messages["capture"];
}) {
  const [state, action, pending] = useActionState(confirmDraft, {} as FormState);
  const [discardState, discard, discarding] = useActionState(discardDraft, {} as FormState);
  const [rating, rate] = useActionState(rateDraft, {} as FormState);
  const x = draft.extracted;
  const [kind, setKind] = useState<Kind | "">(["enquiry", "promise", "note"].includes(draft.kind) ? (draft.kind as Kind) : "");
  const [customerId, setCustomerId] = useState(draft.customerId ?? "");
  const lines = (x.lines as { description: string; qty: number | null; unit: string | null }[] | undefined) ?? [];
  const itemsText = lines.map((l) => [l.description, l.qty !== null ? `– ${l.qty} ${l.unit ?? ""}`.trim() : ""].filter(Boolean).join(" ")).join("\n");
  const s = (k: string) => (x[k] === null || x[k] === undefined ? "" : String(x[k]));
  const chip = "cursor-pointer rounded-md border border-border px-md py-sm text-label-lg has-checked:border-kesarix-orange has-checked:bg-kesarix-orange-tint";

  return (
    <div className="flex flex-col gap-md">
      <form action={action} className="flex flex-col gap-md">
        <input type="hidden" name="draftId" value={draft.id} />
        <input type="hidden" name="originalLines" value={JSON.stringify(lines)} />
        <input type="hidden" name="originalItems" value={itemsText} />
        <Card className="flex flex-col gap-md">
          <fieldset className="flex flex-wrap gap-sm">
            <legend className="pb-xs text-label-md text-text-muted">{labels.kind}</legend>
            {(["enquiry", "promise", "note"] as const).map((k) => (
              <label key={k} className={chip}>
                <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="sr-only" />
                {labels.kinds[k]}
              </label>
            ))}
          </fieldset>
          <Field label={labels.customer} name="customerId">
            <select name="customerId" value={customerId} onChange={(e) => setCustomerId(e.target.value)} className={inputClass}>
              <option value="">{kind === "enquiry" ? labels.newProspect : labels.chooseCustomer}</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          {suggested.length > 0 && !draft.customerId && (
            <div className="flex flex-wrap items-center gap-sm text-label-md">
              {labels.suggested}:
              {suggested.map((c) => (
                <button key={c.id} type="button" onClick={() => setCustomerId(c.id)} className="rounded-full border border-border px-sm py-xs hover:border-kesarix-orange">
                  {c.name} ({Math.round(c.score * 100)}%)
                </button>
              ))}
            </div>
          )}
          {kind === "enquiry" && !customerId && (
            <div className="grid gap-md md:grid-cols-2">
              <Field label={labels.prospectName} name="prospectName" defaultValue={s("customer_name")} required />
              <Field label={labels.prospectPhone} name="prospectPhone" type="tel" defaultValue={s("customer_phone")} />
            </div>
          )}
          {kind === "enquiry" && (
            <>
              <Field label={labels.requirement} name="requirement" defaultValue={s("requirement")} required maxLength={2000} />
              <label className="flex flex-col gap-xs">
                <span className="text-label-md text-text-muted">{labels.items}</span>
                <textarea name="items" rows={3} defaultValue={itemsText} className={inputClass} />
              </label>
              <Field label={labels.followUp} name="followUp" type="date" defaultValue={s("follow_up_date")} required />
            </>
          )}
          {kind === "promise" && (
            <div className="grid gap-md md:grid-cols-2">
              <Field label={labels.promiseDate} name="promiseDate" type="date" defaultValue={s("promise_date")} required />
              <Field label={labels.promiseAmount} name="promiseAmount" inputMode="decimal" defaultValue={x.promise_amount_paise ? String(Number(x.promise_amount_paise) / 100) : ""} required />
            </div>
          )}
          {(kind === "promise" || kind === "note") && <Field label={labels.note} name="note" defaultValue={s("note")} maxLength={2000} />}
          {kind === "note" && <Field label={labels.followUp} name="followUp" type="date" defaultValue={s("follow_up_date")} />}
        </Card>
        <FormError message={state.error} />
        <div className="flex flex-wrap gap-sm">
          <Button type="submit" variant="primary" icon="check" disabled={pending || !kind}>{labels.confirm}</Button>
        </div>
      </form>
      <div className="flex flex-wrap items-center gap-sm">
        <form action={discard}>
          <input type="hidden" name="draftId" value={draft.id} />
          <Button type="submit" variant="ghost" icon="delete" disabled={discarding}>{labels.discard}</Button>
        </form>
        <FormError message={discardState.error} />
        <span className="ml-auto flex items-center gap-xs text-label-md text-text-muted">
          {rating.ok ? rating.message : (
            <>
              <form action={rate}><input type="hidden" name="draftId" value={draft.id} /><input type="hidden" name="rating" value="up" /><button type="submit" aria-label={labels.helpful} className="px-xs">👍</button></form>
              <form action={rate}><input type="hidden" name="draftId" value={draft.id} /><input type="hidden" name="rating" value="down" /><button type="submit" aria-label={labels.notHelpful} className="px-xs">👎</button></form>
            </>
          )}
        </span>
      </div>
    </div>
  );
}
