"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatIndianMobile } from "@/lib/validation";
import { requestOtp, signInWithEmail, verifyOtp, type LoginState } from "./actions";

export type LoginLabels = {
  signIn: string;
  signInEmail: string;
  signInButton: string;
  mobileLabel: string;
  emailLabel: string;
  sendOtp: string;
  useEmail: string;
  useMobile: string;
  verifyTitle: string;
  linkHint: string;
  otpLabel: string;
  verify: string;
  changeTarget: string;
  errors: Record<NonNullable<LoginState["error"]>, string>;
};

type Props = { next: string; labels: LoginLabels; phoneEnabled: boolean; method?: "email" | "otp" };

const inputClass =
  "min-h-12 w-full rounded-md border border-border-strong bg-surface px-md text-body-md outline-none focus:border-kesarix-orange";

function ErrorText({ id, message }: { id: string; message?: string }) {
  return message ? (
    <p id={id} role="alert" className="text-label-md text-danger-text">
      {message}
    </p>
  ) : null;
}

function VerifyStep({ start, next, labels, onBack }: Omit<Props, "phoneEnabled"> & { start: LoginState; onBack: () => void }) {
  const [state, action, pending] = useActionState(verifyOtp, start);
  const target = start.method === "phone" && start.target ? formatIndianMobile(start.target) : start.target;
  const error = state.error ? labels.errors[state.error] : undefined;

  return (
    <form action={action} className="flex flex-col gap-md">
      <h1 className="text-headline-md">{labels.verifyTitle.replace("{target}", target ?? "")}</h1>
      <input type="hidden" name="next" value={next} />
      <label className="flex flex-col gap-xs">
        <span className="text-label-md text-text-muted">{labels.otpLabel}</span>
        <input
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          aria-invalid={Boolean(error)}
          aria-describedby="otp-error"
          className={`${inputClass} text-center font-mono text-headline-md tracking-[0.5em]`}
        />
      </label>
      <ErrorText id="otp-error" message={error} />
      {start.method === "email" && <p className="text-label-md text-text-muted">{labels.linkHint}</p>}
      <Button type="submit" variant="primary" className="min-h-12" disabled={pending}>
        {labels.verify}
      </Button>
      <button type="button" onClick={onBack} className="self-start text-label-md text-info hover:underline">
        {labels.changeTarget}
      </button>
    </form>
  );
}

function LoginFlow({ next, labels, phoneEnabled, onReset }: Props & { onReset: () => void }) {
  // Open on email while the Supabase project has no SMS provider for phone sign-in.
  const [method, setMethod] = useState<"phone" | "email">(phoneEnabled ? "phone" : "email");
  const [state, action, pending] = useActionState(requestOtp, { step: "request", method: phoneEnabled ? "phone" : "email" });

  if (state.step === "verify") {
    return <VerifyStep start={state} next={next} labels={labels} onBack={onReset} />;
  }

  const error = state.error ? labels.errors[state.error] : undefined;
  return (
    <form action={action} className="flex flex-col gap-md">
      <h1 className="text-headline-md">{method === "phone" ? labels.signIn : labels.signInEmail}</h1>
      <input type="hidden" name="method" value={method} />
      <input type="hidden" name="next" value={next} />
      {method === "phone" ? (
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{labels.mobileLabel}</span>
          <span className="flex items-center rounded-md border border-border-strong bg-surface focus-within:border-kesarix-orange">
            <span className="border-r border-border px-md py-sm text-body-md text-text-muted">+91</span>
            <input
              name="phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              placeholder="98765 43210"
              required
              aria-invalid={Boolean(error)}
              aria-describedby="login-error"
              className="min-h-12 flex-1 bg-transparent px-md text-body-md outline-none"
            />
          </span>
        </label>
      ) : (
        <label className="flex flex-col gap-xs">
          <span className="text-label-md text-text-muted">{labels.emailLabel}</span>
          <input
            name="email"
            type="email"
            autoComplete="email"
            required
            aria-invalid={Boolean(error)}
            aria-describedby="login-error"
            className={inputClass}
          />
        </label>
      )}
      <ErrorText id="login-error" message={error} />
      <Button type="submit" variant="primary" className="min-h-12" disabled={pending}>
        {labels.sendOtp}
      </Button>
      {(phoneEnabled || method === "phone") && (
        <button
          type="button"
          onClick={() => setMethod(method === "phone" ? "email" : "phone")}
          className="self-start text-label-md text-info hover:underline"
        >
          {method === "phone" ? labels.useEmail : labels.useMobile}
        </button>
      )}
    </form>
  );
}

/** TEMPORARY email-only sign-in: email, then Sign in (see lib/auth/email-login.ts). */
function EmailOnlyForm({ next, labels }: Pick<Props, "next" | "labels">) {
  const [state, action, pending] = useActionState(signInWithEmail, { step: "request", method: "email" });
  const error = state.error ? labels.errors[state.error] : undefined;
  return (
    <form action={action} className="flex flex-col gap-md">
      <h1 className="text-headline-md">{labels.signInEmail}</h1>
      <input type="hidden" name="next" value={next} />
      <label className="flex flex-col gap-xs">
        <span className="text-label-md text-text-muted">{labels.emailLabel}</span>
        <input name="email" type="email" autoComplete="email" required autoFocus aria-invalid={Boolean(error)} aria-describedby="login-error" className={inputClass} />
      </label>
      <ErrorText id="login-error" message={error} />
      <Button type="submit" variant="primary" className="min-h-12" disabled={pending}>
        {labels.signInButton}
      </Button>
    </form>
  );
}

/** Two-step OTP sign-in. "Change number" remounts the flow to start clean. */
export function LoginForm(props: Props) {
  return props.method === "email" ? <EmailOnlyForm next={props.next} labels={props.labels} /> : <OtpLoginForm {...props} />;
}

function OtpLoginForm(props: Props) {
  const [attempt, setAttempt] = useState(0);
  return <LoginFlow key={attempt} {...props} onReset={() => setAttempt((n) => n + 1)} />;
}
