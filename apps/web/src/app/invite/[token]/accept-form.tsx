"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import { acceptInvite, type FormState } from "@/lib/auth/actions";

export function AcceptInviteForm({ token, labels }: {
  token: string;
  labels: { yourName: string; accept: string; optional: string };
}) {
  const [state, action, pending] = useActionState(acceptInvite, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-md">
      <FormError message={state.error} />
      <input type="hidden" name="token" value={token} />
      <Field label={labels.yourName} name="displayName" optionalLabel={labels.optional} autoComplete="name" maxLength={120} />
      <Button type="submit" variant="primary" className="min-h-12" disabled={pending}>
        {labels.accept}
      </Button>
    </form>
  );
}
