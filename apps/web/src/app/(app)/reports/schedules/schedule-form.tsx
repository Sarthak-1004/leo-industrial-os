"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { ReportKind, ReportSchedule } from "@/lib/data/intelligence";
import { saveSchedule } from "@/lib/intelligence/actions";

/** DASH-06: one report's schedule for the signed-in member. */
export function ScheduleForm({ report, current, labels }: { report: ReportKind; current: ReportSchedule | undefined; labels: Messages["intel"]["schedules"] }) {
  const [state, action, pending] = useActionState(saveSchedule, {} as FormState);
  const [frequency, setFrequency] = useState(current?.frequency ?? "weekly");
  const days = labels.days as Record<string, string>;
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="report" value={report} />
      <label className="flex items-center gap-sm text-body-md font-medium">
        <input type="checkbox" name="active" defaultChecked={current?.active ?? false} className="h-5 w-5 accent-kesarix-orange" />
        {labels.reports[report]}
      </label>
      <div className="grid grid-cols-3 gap-sm">
        <Field label={labels.frequency} name="frequency">
          <select name="frequency" value={frequency} onChange={(e) => setFrequency(e.target.value as "daily" | "weekly")} className={inputClass}>
            <option value="daily">{labels.daily}</option>
            <option value="weekly">{labels.weekly}</option>
          </select>
        </Field>
        <Field label={labels.weekday} name="weekday">
          <select name="weekday" defaultValue={String(current?.weekday ?? 1)} disabled={frequency === "daily"} className={inputClass}>
            {Object.entries(days).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label={labels.time} name="time" type="time" defaultValue={current?.sendTime ?? "08:00"} />
      </div>
      <FormError message={state.error} />
      <div className="flex items-center gap-sm">
        <Button type="submit" disabled={pending}>{labels.save}</Button>
        {state.ok && <span role="status" className="text-label-md text-success-text">{state.message}</span>}
      </div>
    </form>
  );
}
