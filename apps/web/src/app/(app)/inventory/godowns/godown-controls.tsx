"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { saveGodown } from "@/lib/inventory/actions";

/** INV-08: rename, make default or archive a godown. */
export function GodownRow({ godown, labels }: { godown: { id: string; name: string; isDefault: boolean }; labels: Messages["godowns"] }) {
  const [state, action, pending] = useActionState(saveGodown, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-xs">
      <input type="hidden" name="locationId" value={godown.id} />
      <div className="flex flex-wrap items-center gap-sm">
        <input name="name" defaultValue={godown.name} aria-label={labels.name} required maxLength={80} className={`${inputClass} max-w-xs`} />
        <Button type="submit" disabled={pending}>{labels.save}</Button>
        {!godown.isDefault && (
          <>
            <Button type="submit" name="makeDefault" value="yes" disabled={pending}>{labels.makeDefault}</Button>
            <Button type="submit" name="archive" value="yes" disabled={pending}>{labels.archive}</Button>
          </>
        )}
      </div>
      <FormError message={state.error} />
    </form>
  );
}

export function AddGodown({ labels }: { labels: Messages["godowns"] }) {
  const [state, action, pending] = useActionState(saveGodown, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-xs">
      <div className="flex flex-wrap items-center gap-sm">
        <input name="name" aria-label={labels.name} placeholder={labels.name} required maxLength={80} className={`${inputClass} max-w-xs`} />
        <Button type="submit" variant="primary" icon="add" disabled={pending}>{labels.add}</Button>
      </div>
      <FormError message={state.error} />
    </form>
  );
}
