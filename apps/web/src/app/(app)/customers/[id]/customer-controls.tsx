"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { Contact } from "@/lib/data/types";
import { formatIndianMobile } from "@/lib/validation";
import { archiveContact, cancelPromise, createPromise, logFollowUp, saveContact } from "../actions";

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

function Saved({ state }: { state: FormState }) {
  return state.ok && state.message ? (
    <p role="status" className="rounded-md bg-success-tint px-md py-sm text-label-md text-success-text">
      {state.message}
    </p>
  ) : null;
}

/** Log a call/visit/note, or a payment promise (COL-05). */
export function FollowUpPanel({ customerId, today, defaultAmount, labels }: {
  customerId: string;
  today: string;
  defaultAmount: string;
  labels: Messages["followUp"];
}) {
  const [mode, setMode] = useState<"activity" | "promise">("activity");
  const [activityState, activityAction, activityPending] = useActionState(logFollowUp, {} as FormState);
  const [promiseState, promiseAction, promisePending] = useActionState(createPromise, {} as FormState);
  const tab = "rounded-sm px-sm py-xs text-label-md aria-pressed:bg-surface aria-pressed:text-on-surface text-text-muted";

  return (
    <Card className="flex flex-col gap-md">
      <div className="inline-flex w-fit gap-xs rounded-md border border-border bg-canvas p-xs" role="group">
        <button type="button" aria-pressed={mode === "activity"} onClick={() => setMode("activity")} className={tab}>
          {labels.title}
        </button>
        <button type="button" aria-pressed={mode === "promise"} onClick={() => setMode("promise")} className={tab}>
          {labels.promiseTitle}
        </button>
      </div>

      {mode === "activity" ? (
        <form action={activityAction} className="grid gap-md md:grid-cols-3">
          <input type="hidden" name="customerId" value={customerId} />
          <Field label={labels.kind} name="kind">
            <select name="kind" defaultValue={activityState.values?.kind ?? "call"} className={inputClass}>
              {(["call", "visit", "whatsapp", "email", "note"] as const).map((k) => (
                <option key={k} value={k}>{labels.kinds[k]}</option>
              ))}
            </select>
          </Field>
          <Field label={labels.outcome} name="outcome">
            <select name="outcome" defaultValue={activityState.values?.outcome ?? ""} className={inputClass}>
              <option value="">{labels.noOutcome}</option>
              {(["reached", "no_answer", "will_pay", "disputed", "wrong_number", "other"] as const).map((o) => (
                <option key={o} value={o}>{labels.outcomes[o]}</option>
              ))}
            </select>
          </Field>
          <Field label={labels.nextAction} name="nextActionOn" type="date" min={today} defaultValue={activityState.values?.nextActionOn ?? ""} error={activityState.fieldErrors?.nextActionOn} />
          <label className="flex flex-col gap-xs md:col-span-3">
            <span className="text-label-md text-text-muted">{labels.note}</span>
            <textarea name="note" rows={2} maxLength={2000} defaultValue={activityState.values?.note ?? ""} className={inputClass} />
          </label>
          <div className="flex flex-col gap-sm md:col-span-3">
            <FormError message={activityState.error} />
            <Saved state={activityState} />
            <div>
              <Button type="submit" variant="primary" disabled={activityPending}>{labels.save}</Button>
            </div>
          </div>
        </form>
      ) : (
        <form action={promiseAction} className="grid gap-md md:grid-cols-3">
          <input type="hidden" name="customerId" value={customerId} />
          <Field label={labels.promiseDate} name="promisedOn" type="date" min={today} required defaultValue={promiseState.values?.promisedOn ?? ""} error={promiseState.fieldErrors?.promisedOn} />
          <Field label={labels.promiseAmount} name="promiseAmount" inputMode="decimal" required defaultValue={promiseState.values?.promiseAmount ?? defaultAmount} error={promiseState.fieldErrors?.promiseAmount} />
          <Field label={labels.note} name="note" maxLength={1000} defaultValue={promiseState.values?.note ?? ""} />
          <div className="flex flex-col gap-sm md:col-span-3">
            <FormError message={promiseState.error} />
            <Saved state={promiseState} />
            <div>
              <Button type="submit" variant="primary" icon="event_available" disabled={promisePending}>{labels.promiseSave}</Button>
            </div>
          </div>
        </form>
      )}
    </Card>
  );
}

/** A destructive action that needs a typed reason (cancel invoice, cancel receipt). */
export function CancelWithReason({ action, hidden, label, reasonLabel }: {
  action: Action;
  hidden: Record<string, string>;
  label: string;
  reasonLabel: string;
}) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  if (state.ok) return null;
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-label-md text-danger-text hover:underline">{label}</summary>
      <form action={formAction} className="mt-sm flex flex-col gap-sm">
        {Object.entries(hidden).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{reasonLabel}</span>
          <input name="reason" required maxLength={500} className={inputClass} />
        </label>
        <FormError message={state.error} />
        <div>
          <Button type="submit" disabled={pending} className="text-danger-text">{label}</Button>
        </div>
      </form>
    </details>
  );
}

export function CancelPromiseButton({ customerId, promiseId, label }: { customerId: string; promiseId: string; label: string }) {
  const [state, action, pending] = useActionState(cancelPromise, {} as FormState);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="customerId" value={customerId} />
      <input type="hidden" name="promiseId" value={promiseId} />
      {state.error && <span role="alert" className="mr-sm text-label-md text-danger-text">{state.error}</span>}
      <button type="submit" disabled={pending} className="text-label-md text-text-muted hover:text-danger-text hover:underline">
        {label}
      </button>
    </form>
  );
}

type ContactLabels = Messages["customer360"]["contacts"] & {
  contactName: string;
  designation: string;
  phone: string;
  email: string;
  whatsappOptIn: string;
  optional: string;
  cancel: string;
};

/** Add (no contact) or edit a contact, with WhatsApp consent (CRM-07). */
export function ContactEditor({ customerId, contact, labels }: { customerId: string; contact?: Contact; labels: ContactLabels }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button icon={contact ? "edit" : "person_add"} onClick={() => setOpen(true)} variant={contact ? "ghost" : "secondary"}>
        {contact ? labels.edit : labels.add}
      </Button>
    );
  }
  // Unmounted on close, so the next open starts with a fresh form state.
  return <ContactForm customerId={customerId} contact={contact} labels={labels} onDone={() => setOpen(false)} />;
}

function ContactForm({ customerId, contact, labels, onDone }: {
  customerId: string;
  contact?: Contact;
  labels: ContactLabels;
  onDone: () => void;
}) {
  const [state, action, pending] = useActionState(async (prev: FormState, formData: FormData) => {
    const result = await saveContact(prev, formData);
    if (result.ok) onDone();
    return result;
  }, {} as FormState);
  const v = (name: string, fallback: string | null | undefined) => state.values?.[name] ?? fallback ?? "";
  return (
    <form action={action} className="grid w-full gap-md rounded-md border border-border p-md md:grid-cols-2">
      <input type="hidden" name="customerId" value={customerId} />
      {contact && <input type="hidden" name="contactId" value={contact.id} />}
      <Field label={labels.contactName} name="name" optionalLabel={labels.optional} defaultValue={v("name", contact?.name)} maxLength={120} />
      <Field label={labels.designation} name="designation" optionalLabel={labels.optional} defaultValue={v("designation", contact?.designation)} maxLength={80} />
      <Field label={labels.phone} name="phone" type="tel" optionalLabel={labels.optional} defaultValue={v("phone", contact?.phone ? formatIndianMobile(contact.phone) : "")} error={state.fieldErrors?.phone} />
      <Field label={labels.email} name="email" type="email" optionalLabel={labels.optional} defaultValue={v("email", contact?.email)} error={state.fieldErrors?.email} />
      <label className="flex items-start gap-sm text-body-sm md:col-span-2">
        <input type="checkbox" name="whatsappOptIn" defaultChecked={state.values ? state.values.whatsappOptIn === "on" : contact?.whatsappOptIn} className="mt-1" />
        {labels.whatsappOptIn}
      </label>
      <label className="flex items-start gap-sm text-body-sm md:col-span-2">
        <input type="checkbox" name="isPrimary" defaultChecked={state.values ? state.values.isPrimary === "on" : (contact?.isPrimary ?? false)} className="mt-1" />
        {labels.makePrimary}
      </label>
      <div className="flex flex-col gap-sm md:col-span-2">
        <FormError message={state.error} />
        <div className="flex gap-sm">
          <Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button>
          <Button onClick={onDone} variant="ghost">{labels.cancel}</Button>
        </div>
      </div>
    </form>
  );
}

export function RemoveContactButton({ customerId, contactId, label }: { customerId: string; contactId: string; label: string }) {
  const [state, action, pending] = useActionState(archiveContact, {} as FormState);
  return (
    <form action={action}>
      <input type="hidden" name="customerId" value={customerId} />
      <input type="hidden" name="contactId" value={contactId} />
      {state.error && <span role="alert" className="mr-sm text-label-md text-danger-text">{state.error}</span>}
      <button type="submit" disabled={pending} className="text-label-md text-text-muted hover:text-danger-text hover:underline">
        {label}
      </button>
    </form>
  );
}
