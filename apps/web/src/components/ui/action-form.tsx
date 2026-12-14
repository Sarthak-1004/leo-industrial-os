"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/lib/auth/actions";
import { Button } from "./button";
import { FormError } from "./field";

/**
 * A form bound to a server action, with its error and success message. Server pages pass the
 * action straight in, so simple settings forms need no client component of their own.
 */
export function ActionForm({ action, hidden = {}, children, submit, variant = "primary", icon, className = "flex flex-col gap-sm", confirm }: {
  action: (prev: FormState, f: FormData) => Promise<FormState>;
  hidden?: Record<string, string>;
  children?: ReactNode;
  submit: string;
  variant?: "primary" | "secondary" | "ghost";
  icon?: string;
  className?: string;
  /** Asks before submitting (for archive / remove). */
  confirm?: string;
}) {
  const [state, run, pending] = useActionState(action, {} as FormState);
  return (
    <form
      action={run}
      className={className}
      onSubmit={confirm ? (e) => { if (!window.confirm(confirm)) e.preventDefault(); } : undefined}
    >
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      <div className="flex flex-wrap items-center gap-sm">
        <Button type="submit" variant={variant} icon={icon} disabled={pending}>{submit}</Button>
        {state.ok && state.message && <span role="status" className="text-label-md text-success-text">{state.message}</span>}
      </div>
      <FormError message={state.error ?? Object.values(state.fieldErrors ?? {})[0]} />
    </form>
  );
}
