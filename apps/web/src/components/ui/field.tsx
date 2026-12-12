import type { ComponentProps, ReactNode } from "react";

export const inputClass =
  "min-h-11 w-full rounded-md border border-border-strong bg-surface px-md py-sm text-body-md outline-none focus:border-kesarix-orange aria-[invalid=true]:border-danger disabled:bg-surface-subtle disabled:text-text-muted";

type FieldProps = {
  label: string;
  name: string;
  error?: string;
  hint?: ReactNode;
  optionalLabel?: string;
  children?: ReactNode;
} & Omit<ComponentProps<"input">, "name">;

/** Label + input + inline error, with the error wired to aria-describedby. */
export function Field({ label, name, error, hint, optionalLabel, children, className = "", ...input }: FieldProps) {
  const errorId = `${name}-error`;
  return (
    <label className={`flex flex-col gap-xs ${className}`}>
      <span className="text-label-md text-text-muted">
        {label}
        {optionalLabel && <span className="font-normal"> ({optionalLabel})</span>}
      </span>
      {children ?? (
        <input
          name={name}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          className={inputClass}
          {...input}
        />
      )}
      {hint && !error && <span className="text-label-md text-text-muted">{hint}</span>}
      {error && (
        <span id={errorId} role="alert" className="text-label-md text-danger-text">
          {error}
        </span>
      )}
    </label>
  );
}

export function FormError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="rounded-md bg-danger-tint px-md py-sm text-label-md text-danger-text">
      {message}
    </p>
  ) : null;
}
