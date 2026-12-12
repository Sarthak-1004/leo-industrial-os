"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { RECEIPT_MODES } from "@/lib/data/types";
import { formatDay, formatINR } from "@/lib/format";
import { parseRupeesToPaise } from "@/lib/validation";
import { allocateReceipt, recordPayment } from "../../actions";

type OpenInvoice = { id: string; invoiceRef: string; dueDate: string; balance: number };

const toRupees = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

/**
 * Record a receipt and allocate it (COL-02), or, with `receipt`, allocate an earlier
 * receipt's on-account remainder. The server re-validates every amount.
 */
export function PaymentForm({ customerId, invoices, today, tallyEnabled, receipt, labels, errors }: {
  customerId: string;
  invoices: OpenInvoice[];
  today: string;
  tallyEnabled: boolean;
  receipt?: { id: string; unallocated: number };
  labels: Messages["payment"];
  errors: Messages["forms"]["errors"];
}) {
  const allocating = Boolean(receipt);
  const [state, action, pending] = useActionState(allocating ? allocateReceipt : recordPayment, {} as FormState);
  const [amountText, setAmountText] = useState(state.values?.amount ?? (receipt ? toRupees(receipt.unallocated) : ""));
  const [mode, setMode] = useState(state.values?.mode ?? "neft_rtgs");
  const [alloc, setAlloc] = useState<Record<string, string>>({});

  const amount = receipt ? receipt.unallocated : (parseRupeesToPaise(amountText) ?? 0);
  const allocatedPaise = invoices.reduce((s, i) => s + (parseRupeesToPaise(alloc[i.id] ?? "") ?? 0), 0);
  const over = allocatedPaise > amount;
  const tooHigh = invoices.some((i) => (parseRupeesToPaise(alloc[i.id] ?? "") ?? 0) > i.balance);

  function allocateOldestFirst() {
    let left = amount;
    const next: Record<string, string> = {};
    for (const i of [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
      const take = Math.min(left, i.balance);
      next[i.id] = take > 0 ? toRupees(take) : "";
      left -= take;
    }
    setAlloc(next);
  }

  return (
    <form action={action} className="flex max-w-2xl flex-col gap-md">
      <input type="hidden" name="customerId" value={customerId} />
      {receipt && <input type="hidden" name="receiptId" value={receipt.id} />}
      <FormError message={state.error} />

      {!allocating && (
        <Card className="flex flex-col gap-md">
          <Field
            label={labels.amount}
            name="amount"
            inputMode="decimal"
            required
            autoFocus
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            placeholder="1,50,000"
            error={state.fieldErrors?.amount}
            className="text-headline-md"
          />
          <Field label={labels.date} name="receivedOn" type="date" required max={today} defaultValue={state.values?.receivedOn ?? today} error={state.fieldErrors?.receivedOn} />
          <fieldset className="flex flex-col gap-xs">
            <legend className="pb-xs text-label-md text-text-muted">{labels.mode}</legend>
            <div className="flex flex-wrap gap-sm">
              {RECEIPT_MODES.map((m) => (
                <label key={m} className="cursor-pointer rounded-md border border-border px-md py-sm text-label-lg has-checked:border-kesarix-orange has-checked:bg-kesarix-orange-tint has-checked:text-kesarix-orange-text">
                  <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="sr-only" />
                  {labels.modes[m]}
                </label>
              ))}
            </div>
          </fieldset>
          <Field label={labels.reference} name="reference" maxLength={80} defaultValue={state.values?.reference ?? ""} className="font-mono" />
          <Field label={labels.notes} name="notes" maxLength={1000} defaultValue={state.values?.notes ?? ""} />
        </Card>
      )}

      <Card className="flex flex-col gap-sm">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <h2 className="text-title-md">{labels.allocate}</h2>
          {invoices.length > 0 && (
            <Button onClick={allocateOldestFirst} icon="auto_fix_high" disabled={amount <= 0}>
              {labels.autoAllocate}
            </Button>
          )}
        </div>
        {invoices.length === 0 ? (
          <p className="text-body-sm text-text-muted">{labels.noOpenInvoices}</p>
        ) : (
          <ul className="divide-y divide-border">
            {invoices.map((i) => {
              const value = parseRupeesToPaise(alloc[i.id] ?? "") ?? 0;
              return (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-sm py-sm">
                  <span>
                    <span className="block font-mono text-mono-sm">{i.invoiceRef}</span>
                    <span className="block text-label-md text-text-muted">
                      {fill(labels.due, { date: formatDay(i.dueDate) })} · {fill(labels.balance, { amount: formatINR(i.balance) })}
                    </span>
                  </span>
                  <label className="w-40">
                    <span className="sr-only">{i.invoiceRef}</span>
                    <input
                      name={`alloc:${i.id}`}
                      inputMode="decimal"
                      value={alloc[i.id] ?? ""}
                      onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })}
                      aria-invalid={value > i.balance}
                      className={`${inputClass} text-right tabular-nums`}
                      placeholder="0"
                    />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <p className={`text-label-md tabular-nums ${over || tooHigh ? "text-danger-text" : "text-text-muted"}`} aria-live="polite">
          {fill(labels.allocated, { amount: formatINR(allocatedPaise), total: formatINR(amount) })}
          {!over && amount - allocatedPaise > 0 && ` · ${fill(labels.onAccount, { amount: formatINR(amount - allocatedPaise) })}`}
          {over && ` · ${errors.overAllocated}`}
          {tooHigh && ` · ${errors.allocationTooHigh}`}
        </p>
      </Card>

      {tallyEnabled && !allocating && (
        <p className="flex items-center gap-sm rounded-md bg-info-tint px-md py-sm text-label-md text-info-text">
          <Icon name="info" className="text-[16px]" />
          {labels.provisional}
        </p>
      )}

      <div>
        <Button type="submit" variant="primary" icon="check" disabled={pending || over || tooHigh || amount <= 0} className="min-h-12 w-full sm:w-auto">
          {allocating ? labels.allocateTitle : labels.save}
        </Button>
      </div>
    </form>
  );
}
