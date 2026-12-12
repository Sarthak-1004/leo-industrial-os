"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { MessagingSettings } from "@/lib/data/messaging";
import { saveMessagingSettings, saveReminderRules } from "@/lib/messaging/actions";

function Status({ state }: { state: FormState }) {
  return (
    <>
      <FormError message={state.error} />
      {state.ok && state.message && <p role="status" className="text-label-md text-success-text">{state.message}</p>}
    </>
  );
}

export function MessagingSettingsForm({ settings, msmeTenant, labels }: { settings: MessagingSettings; msmeTenant: boolean; labels: Messages["whatsapp"] }) {
  const [state, action, pending] = useActionState(saveMessagingSettings, {} as FormState);
  const fe = state.fieldErrors ?? {};
  const v = (k: string, fallback: string | null) => state.values?.[k] ?? fallback ?? "";
  return (
    <form action={action} className="flex flex-col gap-lg">
      <section className="grid gap-md md:grid-cols-2">
        <h2 className="text-title-md md:col-span-2">{labels.sectionNumber}</h2>
        <Field label={labels.phoneNumberId} name="phoneNumberId" inputMode="numeric" defaultValue={v("phoneNumberId", settings.phoneNumberId)} hint={labels.phoneNumberIdHint} error={fe.phoneNumberId} className="font-mono" />
        <Field label={labels.displayNumber} name="displayNumber" inputMode="tel" placeholder="919825012345" defaultValue={v("displayNumber", settings.displayNumber)} error={fe.displayNumber} />
      </section>
      <section className="grid gap-md md:grid-cols-2">
        <h2 className="text-title-md md:col-span-2">{labels.sectionUpi}</h2>
        <Field label={labels.upiVpa} name="upiVpa" placeholder="yourcompany@hdfcbank" defaultValue={v("upiVpa", settings.upiVpa)} hint={labels.upiVpaHint} error={fe.upiVpa} className="font-mono" />
        <Field label={labels.upiPayee} name="upiPayee" maxLength={100} defaultValue={v("upiPayee", settings.upiPayee)} />
      </section>
      <section className="flex flex-col gap-sm">
        <h2 className="text-title-md">{labels.sectionQuiet}</h2>
        <div className="flex flex-wrap items-center gap-sm text-body-sm">
          {labels.quietStart}
          <input type="time" name="quietStart" defaultValue={settings.quietStart} className={`${inputClass} w-auto`} aria-label={labels.quietStart} />
          {labels.quietEnd}
          <input type="time" name="quietEnd" defaultValue={settings.quietEnd} className={`${inputClass} w-auto`} aria-label={labels.quietEnd} />
        </div>
        {msmeTenant && (
          <label className="flex items-start gap-sm text-body-sm">
            <input type="checkbox" name="msmeTemplateEnabled" defaultChecked={settings.msmeTemplateEnabled} className="mt-1" />
            {labels.msmeWording}
          </label>
        )}
      </section>
      <Status state={state} />
      <div>
        <Button type="submit" variant="primary" disabled={pending}>{labels.save}</Button>
      </div>
    </form>
  );
}

export function ReminderRulesForm({ settings, offsetsText, labels, tones }: {
  settings: MessagingSettings;
  offsetsText: string;
  labels: Messages["whatsapp"];
  tones: Messages["reminders"]["tones"];
}) {
  const [state, action, pending] = useActionState(saveReminderRules, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-md">
      <p className="text-body-sm text-text-muted">{labels.autoHint}</p>
      <div className="grid gap-md md:grid-cols-2">
        <Field label={labels.offsets} name="offsets" defaultValue={state.values?.offsets ?? offsetsText} error={state.fieldErrors?.offsets} className="font-mono" />
        <Field label={labels.tone} name="tone">
          <select name="tone" defaultValue={settings.reminderTone} className={inputClass}>
            <option value="polite">{tones.polite}</option>
            <option value="firm">{tones.firm}</option>
          </select>
        </Field>
      </div>
      {!settings.remindersActive && (
        <label className="flex items-start gap-sm text-body-sm">
          <input type="checkbox" name="reviewed" className="mt-1" />
          {labels.reviewed}
        </label>
      )}
      <Status state={state} />
      <div className="flex flex-wrap gap-sm">
        <Button type="submit" name="intent" value="save" disabled={pending}>{labels.saveDays}</Button>
        {settings.remindersActive ? (
          <Button type="submit" name="intent" value="off" variant="ghost" disabled={pending}>{labels.turnOff}</Button>
        ) : (
          <Button type="submit" name="intent" value="on" variant="primary" icon="schedule_send" disabled={pending || !settings.phoneNumberId}>{labels.turnOn}</Button>
        )}
      </div>
    </form>
  );
}
