"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { approveMapping, generateConnectorKey, type KeyState, selectCompany } from "./actions";

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

/** Generates a key and shows it once, with the ready-to-save connector.json. */
export function GenerateKey({ leoUrl, label, labels, variant = "primary" }: {
  leoUrl: string;
  label: string;
  labels: Messages["tally"];
  variant?: "primary" | "secondary";
}) {
  const [state, action, pending] = useActionState(generateConnectorKey, {} as KeyState);
  const [copied, setCopied] = useState(false);
  if (state.key) {
    const config = JSON.stringify({ leoUrl, key: state.key }, null, 2);
    return (
      <div role="status" className="flex flex-col gap-sm rounded-md border border-warning bg-warning-tint p-md">
        <p className="text-label-lg text-warning-text">{labels.keyTitle}</p>
        <p className="text-body-sm text-warning-text">{labels.keyOnce}</p>
        <ol className="flex list-decimal flex-col gap-xs pl-lg text-body-sm text-on-surface">
          <li>{labels.install1}</li>
          <li>{labels.install2}</li>
          <li>
            {labels.install3}
            <pre className="mt-xs overflow-x-auto rounded-sm bg-surface p-sm font-mono text-mono-sm">{config}</pre>
          </li>
          <li>{labels.install4}</li>
          <li>{labels.install5}</li>
        </ol>
        <div>
          <Button
            icon="content_copy"
            onClick={async () => {
              await navigator.clipboard.writeText(config);
              setCopied(true);
            }}
          >
            {copied ? labels.copied : labels.copy}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-sm">
      <FormError message={state.error} />
      <div>
        <Button type="submit" variant={variant} icon="key" disabled={pending}>{label}</Button>
      </div>
    </form>
  );
}

/** A one-button form for a server action, with an optional confirmation and result message. */
export function ActionButton({ action, label, icon, variant = "secondary", confirmText, danger = false }: {
  action: Action;
  label: string;
  icon?: string;
  variant?: "primary" | "secondary" | "ghost";
  confirmText?: string;
  danger?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {} as FormState);
  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (confirmText && !window.confirm(confirmText)) e.preventDefault();
      }}
      className="flex flex-col gap-xs"
    >
      <div>
        <Button type="submit" variant={variant} icon={icon} disabled={pending} className={danger ? "text-danger-text" : ""}>{label}</Button>
      </div>
      <FormError message={state.error} />
      {state.ok && state.message && <p role="status" className="text-label-md text-success-text">{state.message}</p>}
    </form>
  );
}

export function CompanyPicker({ companies, labels }: { companies: string[]; labels: Messages["tally"] }) {
  const [state, action, pending] = useActionState(selectCompany, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      <fieldset className="flex flex-col gap-xs">
        <legend className="pb-xs text-title-md">{labels.selectCompany}</legend>
        <p className="pb-xs text-body-sm text-text-muted">{labels.selectCompanyHint}</p>
        {companies.map((c, i) => (
          <label key={c} className="flex cursor-pointer items-center gap-sm rounded-md border border-border p-sm has-checked:border-kesarix-orange has-checked:bg-kesarix-orange-tint">
            <input type="radio" name="company" value={c} defaultChecked={i === 0} required />
            <span className="text-body-md">{c}</span>
          </label>
        ))}
      </fieldset>
      <FormError message={state.error} />
      <div>
        <Button type="submit" variant="primary" disabled={pending}>{labels.useCompany}</Button>
      </div>
    </form>
  );
}

export function ApproveForm({ manualOpen, labels }: { manualOpen: number; labels: Messages["tally"] }) {
  const [state, action, pending] = useActionState(approveMapping as Action, {} as FormState);
  return (
    <form action={action} className="flex flex-col gap-sm">
      {manualOpen > 0 && (
        <label className="flex items-start gap-sm text-body-sm">
          <input type="checkbox" name="replaceManual" defaultChecked className="mt-1" />
          {labels.replaceManual.replace("{count}", String(manualOpen))}
        </label>
      )}
      <p className="text-body-sm text-text-muted">{labels.approveHint}</p>
      <FormError message={state.error} />
      <div>
        <Button type="submit" variant="primary" icon="sync" disabled={pending}>{labels.approve}</Button>
      </div>
    </form>
  );
}
