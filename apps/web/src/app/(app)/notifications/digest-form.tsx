"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, inputClass } from "@/components/ui/field";
import type { FormState } from "@/lib/auth/actions";
import { updateMyDigest } from "@/lib/messaging/actions";

export function DigestForm({ enabled, time, labels }: { enabled: boolean; time: string; labels: { on: string; at: string; save: string } }) {
  const [state, action, pending] = useActionState(updateMyDigest, {} as FormState);
  return (
    <form action={action} className="flex flex-wrap items-center gap-md">
      <label className="flex items-center gap-sm text-body-sm">
        <input type="checkbox" name="enabled" defaultChecked={enabled} />
        {labels.on}
      </label>
      <label className="flex items-center gap-sm text-body-sm">
        {labels.at}
        <input type="time" name="time" defaultValue={time} className={`${inputClass} w-auto`} />
      </label>
      <Button type="submit" disabled={pending}>{labels.save}</Button>
      <FormError message={state.error} />
      {state.ok && state.message && <span role="status" className="text-label-md text-success-text">{state.message}</span>}
    </form>
  );
}
