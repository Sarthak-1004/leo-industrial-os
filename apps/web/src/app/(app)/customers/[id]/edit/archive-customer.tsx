"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import type { FormState } from "@/lib/auth/actions";
import { setCustomerArchived } from "../../actions";

export function ArchiveCustomer({ customerId, archived, labels }: {
  customerId: string;
  archived: boolean;
  labels: { archive: string; unarchive: string; hint: string };
}) {
  const [state, action, pending] = useActionState(setCustomerArchived, {} as FormState);
  return (
    <form action={action} className="flex max-w-4xl flex-col gap-sm border-t border-border pt-md">
      <input type="hidden" name="customerId" value={customerId} />
      <input type="hidden" name="archived" value={archived ? "false" : "true"} />
      <FormError message={state.error} />
      <p className="text-body-sm text-text-muted">{labels.hint}</p>
      <div>
        <Button type="submit" icon={archived ? "unarchive" : "archive"} disabled={pending}>
          {archived ? labels.unarchive : labels.archive}
        </Button>
      </div>
    </form>
  );
}
