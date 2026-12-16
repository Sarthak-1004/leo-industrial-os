"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { type EnrollState, removeMfaFactor, setMfaRequired, startMfaEnroll, verifyMfaCode } from "@/lib/auth/mfa-actions";

type Labels = Messages["mfa"];

function Status({ state }: { state: FormState }) {
  return state.ok && state.message ? <p role="status" className="text-label-md text-success-text">{state.message}</p> : null;
}

/** Enter the 6-digit code from the authenticator app. */
export function MfaCodeForm({ factorId, next, labels }: { factorId: string; next?: string; labels: Labels }) {
  const [state, action, pending] = useActionState(verifyMfaCode, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <input type="hidden" name="factorId" value={factorId} />
      {next && <input type="hidden" name="next" value={next} />}
      <Field
        label={labels.codeLabel}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9 ]{6,7}"
        maxLength={7}
        required
        autoFocus
        className="max-w-xs"
      />
      <FormError message={state.error} />
      <Status state={state} />
      <Button type="submit" variant="primary" disabled={pending} className="self-start">
        {labels.verify}
      </Button>
    </form>
  );
}

/** Add an authenticator app: show the QR code and secret, then confirm with a code. */
export function MfaEnroll({ next, labels }: { next?: string; labels: Labels }) {
  const [state, action, pending] = useActionState(startMfaEnroll, {} as EnrollState);
  if (state.factorId && state.qr) {
    return (
      <div className="flex flex-col gap-md">
        <ol className="list-decimal pl-lg text-body-sm">
          <li>{labels.step1}</li>
          <li>{labels.step2}</li>
        </ol>
        {/* The QR code is an SVG data URL from Supabase: nothing to optimise, so a plain img. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={state.qr} alt={labels.qrAlt} width={180} height={180} className="rounded-md border border-border bg-white p-sm" />
        <p className="text-label-md text-text-muted">
          {labels.secretLabel} <code className="break-all font-mono text-mono-sm text-on-surface">{state.secret}</code>
        </p>
        <MfaCodeForm factorId={state.factorId} next={next} labels={labels} />
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-sm">
      <FormError message={state.error} />
      <Button type="submit" variant="primary" icon="phonelink_lock" disabled={pending} className="self-start">
        {labels.setUp}
      </Button>
    </form>
  );
}

export function MfaRemove({ factorId, labels }: { factorId: string; labels: Labels }) {
  const [state, action, pending] = useActionState(removeMfaFactor, {} as FormState);
  return (
    <form action={action} className="flex flex-col items-end gap-xs">
      <input type="hidden" name="factorId" value={factorId} />
      <Button type="submit" icon="delete" disabled={pending}>{labels.remove}</Button>
      <FormError message={state.error} />
    </form>
  );
}

export function MfaRequiredToggle({ required, labels }: { required: boolean; labels: Labels }) {
  const [state, action, pending] = useActionState(setMfaRequired, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <label className="flex items-start gap-sm">
        <input type="checkbox" name="required" defaultChecked={required} className="mt-1 h-4 w-4" />
        <span className="flex flex-col">
          <span className="text-body-md">{labels.requireLabel}</span>
          <span className="text-label-md text-text-muted">{labels.requireHint}</span>
        </span>
      </label>
      <FormError message={state.error} />
      <Status state={state} />
      <Button type="submit" disabled={pending} className="self-start">{labels.save}</Button>
    </form>
  );
}
