"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { FormState } from "@/lib/auth/actions";
import { emailInvitation } from "@/lib/messaging/actions";
import { changeRole, createInvite, type InviteState, revokeInvite, setMemberStatus } from "../actions";

type RoleOption = { value: string; label: string };

export function InviteForm({
  roles,
  labels,
}: {
  roles: RoleOption[];
  labels: {
    title: string;
    inviteBy: string;
    mobile: string;
    email: string;
    role: string;
    send: string;
    created: string;
    copy: string;
    copied: string;
    share: string;
    emailed: string;
    emailUnavailable: string;
  };
}) {
  const [state, action, pending] = useActionState(createInvite, {} as InviteState);
  const [by, setBy] = useState<"phone" | "email">("phone");
  const [copied, setCopied] = useState(false);

  return (
    <Card className="flex flex-col gap-md">
      <CardHeader title={labels.title} />
      <form action={action} className="grid gap-md md:grid-cols-[auto_1fr_auto_auto] md:items-end">
        <fieldset className="flex flex-col gap-xs">
          <legend className="pb-xs text-label-md text-text-muted">{labels.inviteBy}</legend>
          <div className="inline-flex gap-xs rounded-md border border-border bg-canvas p-xs">
            {(["phone", "email"] as const).map((option) => (
              <label
                key={option}
                className="cursor-pointer rounded-sm px-sm py-xs text-label-md text-text-muted has-checked:bg-surface has-checked:text-on-surface"
              >
                <input
                  type="radio"
                  name="by"
                  value={option}
                  checked={by === option}
                  onChange={() => setBy(option)}
                  className="sr-only"
                />
                {option === "phone" ? labels.mobile : labels.email}
              </label>
            ))}
          </div>
        </fieldset>
        <Field
          key={by}
          label={by === "phone" ? labels.mobile : labels.email}
          name="target"
          type={by === "phone" ? "tel" : "email"}
          inputMode={by === "phone" ? "numeric" : "email"}
          placeholder={by === "phone" ? "98765 43210" : "name@company.com"}
          required
          error={state.fieldErrors?.target}
        />
        <Field label={labels.role} name="role">
          <select name="role" defaultValue="sales_executive" className={inputClass}>
            {roles.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Button type="submit" variant="primary" icon="person_add" className="min-h-11" disabled={pending}>
          {labels.send}
        </Button>
      </form>
      <FormError message={state.error} />
      {state.link && (
        <div role="status" className="flex flex-col gap-sm rounded-md bg-success-tint p-md text-success-text">
          {state.emailedTo && <p className="text-label-md font-semibold">{labels.emailed.replace("{email}", state.emailedTo)}</p>}
          {state.emailUnavailable && <p className="text-label-md">{labels.emailUnavailable}</p>}
          <p className="text-label-md">{labels.created}</p>
          <code className="break-all rounded-sm bg-surface px-sm py-xs font-mono text-mono-sm text-on-surface">
            {state.link}
          </code>
          <div className="flex flex-wrap gap-sm">
            <Button
              icon="content_copy"
              onClick={async () => {
                await navigator.clipboard.writeText(state.link ?? "");
                setCopied(true);
              }}
            >
              {copied ? labels.copied : labels.copy}
            </Button>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(state.shareText ?? state.link)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg text-on-surface hover:bg-surface-subtle"
            >
              {labels.share}
            </a>
          </div>
        </div>
      )}
    </Card>
  );
}

export function MemberControls({
  membershipId,
  role,
  status,
  roles,
  labels,
}: {
  membershipId: string;
  role: string;
  status: "active" | "disabled";
  roles: RoleOption[];
  labels: { role: string; enable: string; disable: string };
}) {
  const [roleState, roleAction, rolePending] = useActionState(changeRole, {} as FormState);
  const [statusState, statusAction, statusPending] = useActionState(setMemberStatus, {} as FormState);
  const error = roleState.error ?? statusState.error;

  return (
    <div className="flex flex-col gap-xs">
      <div className="flex flex-wrap items-center gap-sm">
        <form action={roleAction}>
          <input type="hidden" name="membershipId" value={membershipId} />
          <label>
            <span className="sr-only">{labels.role}</span>
            <select
              name="role"
              defaultValue={role}
              disabled={rolePending}
              onChange={(e) => e.currentTarget.form?.requestSubmit()}
              className="rounded-md border border-border-strong bg-surface px-sm py-xs text-body-sm"
            >
              {roles.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </form>
        <form action={statusAction}>
          <input type="hidden" name="membershipId" value={membershipId} />
          <input type="hidden" name="status" value={status === "active" ? "disabled" : "active"} />
          <Button type="submit" variant="ghost" disabled={statusPending} className="px-sm py-xs">
            {status === "active" ? labels.disable : labels.enable}
          </Button>
        </form>
      </div>
      {error && (
        <span role="alert" className="text-label-md text-danger-text">
          {error}
        </span>
      )}
    </div>
  );
}

export function RevokeInviteButton({ id, label }: { id: string; label: string }) {
  const [state, action, pending] = useActionState(revokeInvite, {} as FormState);
  return (
    <form action={action} className="flex items-center gap-sm">
      <input type="hidden" name="id" value={id} />
      {state.error && (
        <span role="alert" className="text-label-md text-danger-text">
          {state.error}
        </span>
      )}
      <Button type="submit" variant="ghost" icon="block" disabled={pending}>
        {label}
      </Button>
    </form>
  );
}

/** NOT-03: email a pending email invitation again (at most 3 a day each). */
export function EmailInviteButton({ id, label }: { id: string; label: string }) {
  const [state, action, pending] = useActionState(emailInvitation, {} as FormState);
  return (
    <form action={action} className="flex flex-col items-end gap-xs">
      <input type="hidden" name="invitationId" value={id} />
      <Button type="submit" variant="ghost" icon="mail" disabled={pending || state.ok}>{state.ok ? state.message : label}</Button>
      <FormError message={state.error} />
    </form>
  );
}
