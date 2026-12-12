"use client";

import { useActionState, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormError, inputClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import { formatDay, formatINR } from "@/lib/format";
import { createStatementLink, queueReminder, type ReminderState, type ShareState } from "@/lib/messaging/actions";
import { renderTemplate, type Lang, type TemplateKey } from "@/lib/whatsapp/templates";
import { formatIndianMobile } from "@/lib/validation";

type Contact = { id: string; name: string | null; phone: string; consent: boolean };
type Invoice = { id: string; ref: string; due: string; balance: number; daysOverdue: number };

/** COL-06 composer: pick contact, tone, language and invoices; preview; send via Leo or own WhatsApp. */
export function ReminderComposer({ customerId, customerName, company, contacts, invoices, defaultLanguage, msmeEnabled, msmeDeadline, waConnected, quiet, labels }: {
  customerId: string;
  customerName: string;
  company: string;
  contacts: Contact[];
  invoices: Invoice[];
  defaultLanguage: Lang;
  msmeEnabled: boolean;
  msmeDeadline: string | null;
  waConnected: boolean;
  quiet: { start: string; end: string };
  labels: Messages["reminders"];
}) {
  const [state, action, pending] = useActionState(queueReminder, {} as ReminderState);
  const [share, shareAction, sharing] = useActionState(createStatementLink, {} as ShareState);
  const firstConsenting = contacts.find((c) => c.consent) ?? contacts[0];
  const [contactId, setContactId] = useState(firstConsenting?.id ?? "");
  const [tone, setTone] = useState<"polite" | "firm" | "msme">("polite");
  const [lang, setLang] = useState<Lang>(defaultLanguage);
  // Overdue invoices by default; all open invoices when nothing is overdue yet.
  const overdueIds = invoices.filter((i) => i.daysOverdue > 0).map((i) => i.id);
  const [selected, setSelected] = useState<Set<string>>(new Set(overdueIds.length ? overdueIds : invoices.map((i) => i.id)));
  const [later, setLater] = useState(false);
  const contact = contacts.find((c) => c.id === contactId);

  const chosen = invoices.filter((i) => selected.has(i.id));
  const params = {
    customer_name: customerName,
    company,
    total_paise: chosen.reduce((s, i) => s + i.balance, 0),
    oldest_days: Math.max(0, ...chosen.map((i) => i.daysOverdue)),
    invoice_count: chosen.length,
    msme_deadline: msmeDeadline,
    invoices: chosen.map((i) => ({ ref: i.ref, due: i.due, balance_paise: i.balance, days_overdue: i.daysOverdue })),
  };
  const preview = useMemo(
    () => renderTemplate(`payment_reminder_${tone}` as TemplateKey, lang, params, { link: labels.previewLink }).text,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tone, lang, selected, labels.previewLink],
  );
  const ownText = share.url ? renderTemplate(`payment_reminder_${tone}` as TemplateKey, lang, params, { link: share.url }).text : null;

  if (contacts.length === 0) return <Card className="text-body-sm text-text-muted">{labels.noContacts}</Card>;
  if (invoices.length === 0) return <Card className="text-body-sm text-text-muted">{labels.noOpen}</Card>;

  const chip = "cursor-pointer rounded-md border border-border px-md py-sm text-label-lg has-checked:border-kesarix-orange has-checked:bg-kesarix-orange-tint has-checked:text-kesarix-orange-text";

  return (
    <div className="grid gap-md lg:grid-cols-[1fr_380px]">
      <form action={action} className="flex flex-col gap-md">
        <input type="hidden" name="customerId" value={customerId} />
        <Card className="flex flex-col gap-md">
          <fieldset className="flex flex-col gap-xs">
            <legend className="pb-xs text-label-md text-text-muted">{labels.contact}</legend>
            {contacts.map((c) => (
              <label key={c.id} className={`flex items-center gap-sm rounded-md border border-border p-sm ${c.consent ? "cursor-pointer" : "opacity-60"} has-checked:border-kesarix-orange`}>
                <input type="radio" name="contactId" value={c.id} checked={contactId === c.id} onChange={() => setContactId(c.id)} />
                <span className="text-body-sm">{c.name ?? "—"}</span>
                <span className="font-mono text-mono-sm text-text-muted">{c.phone.length === 12 ? formatIndianMobile(c.phone) : c.phone}</span>
                {!c.consent && <span className="text-label-sm text-warning-text">({labels.noConsent})</span>}
              </label>
            ))}
          </fieldset>

          <fieldset className="flex flex-col gap-xs">
            <legend className="pb-xs text-label-md text-text-muted">{labels.tone}</legend>
            <div className="flex flex-wrap gap-sm">
              {(["polite", "firm", ...(msmeEnabled ? (["msme"] as const) : [])] as const).map((k) => (
                <label key={k} className={chip}>
                  <input type="radio" name="tone" value={k} checked={tone === k} onChange={() => setTone(k)} className="sr-only" />
                  {labels.tones[k]}
                </label>
              ))}
            </div>
          </fieldset>

          <label className="flex flex-col gap-xs">
            <span className="text-label-md text-text-muted">{labels.language}</span>
            <select name="language" value={lang} onChange={(e) => setLang(e.target.value as Lang)} className={inputClass}>
              <option value="gu">ગુજરાતી</option>
              <option value="hi">हिंदी</option>
              <option value="en">English</option>
            </select>
          </label>

          <fieldset className="flex flex-col gap-xs">
            <legend className="pb-xs text-label-md text-text-muted">{labels.invoices}</legend>
            {invoices.map((i) => (
              <label key={i.id} className="flex items-center justify-between gap-sm rounded-md border border-border p-sm">
                <span className="flex items-center gap-sm">
                  <input
                    type="checkbox"
                    name="invoice"
                    value={i.id}
                    checked={selected.has(i.id)}
                    onChange={() => {
                      const next = new Set(selected);
                      if (next.has(i.id)) next.delete(i.id);
                      else next.add(i.id);
                      setSelected(next);
                    }}
                  />
                  <span className="font-mono text-mono-sm">{i.ref}</span>
                  <span className="text-label-md text-text-muted">{formatDay(i.due)}{i.daysOverdue > 0 && ` · ${i.daysOverdue}d`}</span>
                </span>
                <span className="text-body-sm tabular-nums">{formatINR(i.balance)}</span>
              </label>
            ))}
          </fieldset>

          <fieldset className="flex flex-col gap-xs">
            <legend className="pb-xs text-label-md text-text-muted">{labels.when}</legend>
            <div className="flex flex-wrap items-center gap-sm">
              <label className={chip}>
                <input type="radio" name="whenMode" checked={!later} onChange={() => setLater(false)} className="sr-only" />
                {labels.now}
              </label>
              <label className={chip}>
                <input type="radio" name="whenMode" checked={later} onChange={() => setLater(true)} className="sr-only" />
                {labels.later}
              </label>
              {later && <input type="datetime-local" name="sendAt" required aria-label={labels.sendAt} className={`${inputClass} w-auto`} />}
            </div>
            <p className="text-label-md text-text-muted">{fill(labels.quietHours, quiet)}</p>
          </fieldset>
        </Card>

        <FormError message={state.error} />
        {state.status === "blocked" && state.blockReason && (
          <p role="alert" className="rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text">
            {labels.blockedTitle}: {labels.blocked[state.blockReason as keyof typeof labels.blocked] ?? state.blockReason}
          </p>
        )}
        {state.ok && <p role="status" className="rounded-md bg-success-tint px-md py-sm text-label-md text-success-text">{labels.queued}</p>}

        <div className="flex flex-wrap items-center gap-sm">
          {waConnected ? (
            <Button type="submit" variant="primary" icon="send" disabled={pending || chosen.length === 0 || !contact?.consent || state.ok}>
              {labels.sendViaLeo}
            </Button>
          ) : (
            <p className="text-body-sm text-text-muted">{labels.notConnected}</p>
          )}
        </div>
      </form>

      <aside className="flex flex-col gap-md">
        <Card className="flex flex-col gap-sm">
          <h2 className="text-title-md">{labels.preview}</h2>
          <div className="whitespace-pre-wrap rounded-lg rounded-tl-none bg-[#dcf8c6] p-md text-body-sm text-[#111b21]">{preview}</div>
        </Card>
        <Card className="flex flex-col gap-sm">
          <p className="text-body-sm text-text-muted">{labels.myWhatsAppHint}</p>
          {ownText && contact ? (
            <a
              href={`https://wa.me/${contact.phone}?text=${encodeURIComponent(ownText)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-xs rounded-md bg-success px-md py-sm text-label-lg font-semibold text-white"
            >
              <Icon name="chat" className="text-[18px]" />
              {labels.openMyWhatsApp}
            </a>
          ) : (
            <form action={shareAction}>
              <input type="hidden" name="customerId" value={customerId} />
              <input type="hidden" name="logReminder" value="yes" />
              <Button type="submit" icon="chat" disabled={sharing || chosen.length === 0 || !contact}>{labels.openMyWhatsApp}</Button>
            </form>
          )}
          <FormError message={share.error} />
        </Card>
      </aside>
    </div>
  );
}
