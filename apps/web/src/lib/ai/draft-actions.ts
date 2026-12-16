"use server";

import { createTranslator, getDictionary, isLocale, type Locale, type MessageKey } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import type { FormState } from "@/lib/auth/actions";
import { can, getSession, type Session } from "@/lib/auth/session";
import { getCustomer360 } from "@/lib/data/collections";
import { getEnquiry } from "@/lib/data/sales";
import { formatDay, formatINR, todayIso } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AnthropicDrafter, type Drafter, type DraftInput, type DraftKind, TemplateDrafter } from "./drafter";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DRAFTS_PER_HOUR = 40;

export type DraftState = FormState & { text?: string; phone?: string | null; ai?: boolean; nonce?: number };

function anthropicConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.AI_PROVIDER ?? (env.ANTHROPIC_API_KEY ? "anthropic" : "basic")) === "anthropic";
}

/** What a draft is built from: the facts for the AI, and the same values for the fixed template. */
type Prepared = {
  kind: DraftKind;
  locale: Locale;
  phone: string | null;
  facts: [string, string][];
  template: (t: ReturnType<typeof createTranslator>, sender: string, company: string) => string;
};

async function customerLocale(session: Session, customerId: string | null): Promise<Locale> {
  if (!customerId || session.demo) return session.tenant.default_locale && isLocale(session.tenant.default_locale) ? session.tenant.default_locale : "en";
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.from("customers").select("preferred_locale").eq("id", customerId).maybeSingle();
  const value = (data as { preferred_locale?: string } | null)?.preferred_locale;
  return isLocale(value) ? value : "en";
}

async function contactFor(session: Session, customerId: string | null): Promise<{ name: string | null; phone: string | null }> {
  if (!customerId) return { name: null, phone: null };
  const c = await getCustomer360(session, customerId);
  const contact = c?.contacts.find((x) => x.phone) ?? c?.contacts[0];
  return { name: contact?.name ?? null, phone: contact?.phone ?? null };
}

async function prepareEnquiry(session: Session, id: string): Promise<Prepared | null> {
  if (!can(session, "enquiries.view")) return null;
  const data = await getEnquiry(session, id);
  if (!data) return null;
  const { enquiry: e, lines, quotations, events } = data;
  const [locale, contact] = await Promise.all([customerLocale(session, e.customerId), contactFor(session, e.customerId)]);
  const en = getDictionary("en");
  const quote = quotations.find((q) => q.isLatest && ["sent", "accepted", "expired"].includes(q.status)) ?? null;
  const note = events.find((v) => v.note)?.note ?? null;
  const facts: [string, string][] = [
    ["Customer", e.customerName],
    ...(contact.name ? [["Contact", contact.name] as [string, string]] : []),
    ["Enquiry", `${e.number}, received ${formatDay(e.createdAt.slice(0, 10))}`],
    ["Requirement", e.requirement],
    ...lines.map((l) => ["Item", [l.description, l.qty, l.unit].filter((v) => v !== null && v !== "").join(" ")] as [string, string]),
    ["Stage", en.sales.stages[e.stage]],
    ...(quote ? [["Quotation", `${quote.number}, ${quote.status}, ${formatINR(quote.total)}, valid until ${formatDay(quote.validUntil)}`] as [string, string]] : []),
    ...(note ? [["Last note", note.slice(0, 300)] as [string, string]] : []),
  ];
  return {
    kind: "enquiry_follow_up",
    locale,
    phone: contact.phone ?? e.prospectPhone,
    facts,
    template: (t, sender, company) =>
      t("drafts.enquiry", {
        name: contact.name ?? e.customerName,
        sender,
        company,
        number: e.number,
        requirement: e.requirement,
        quote: quote ? t("drafts.enquiryQuote", { number: quote.number, amount: formatINR(quote.total), date: formatDay(quote.validUntil) }) : "",
      }),
  };
}

async function preparePayment(session: Session, id: string): Promise<Prepared | null> {
  if (!can(session, "receivables.view")) return null;
  const c = await getCustomer360(session, id);
  if (!c) return null;
  const contact = c.contacts.find((x) => x.phone) ?? c.contacts[0] ?? null;
  const overdue = c.invoices.filter((i) => i.daysOverdue > 0 && i.balance > 0).sort((a, b) => b.daysOverdue - a.daysOverdue);
  const promise = c.balance.openPromise;
  const today = todayIso(session.tenant.timezone);
  const facts: [string, string][] = [
    ["Customer", c.customer.name],
    ...(contact?.name ? [["Contact", contact.name] as [string, string]] : []),
    ["Total outstanding", formatINR(c.balance.outstanding)],
    ["Overdue", `${formatINR(c.balance.overdue)} on ${overdue.length} invoices, oldest ${c.balance.oldestDays} days overdue`],
    ...overdue.slice(0, 5).map((i) => ["Invoice", `${i.invoiceRef} dated ${formatDay(i.invoiceDate)}, due ${formatDay(i.dueDate)}, balance ${formatINR(i.balance)}`] as [string, string]),
    ...(promise ? [["Payment promise", `${formatINR(promise.amount)} by ${formatDay(promise.promisedOn)}${promise.promisedOn < today ? " (date has passed)" : ""}`] as [string, string]] : []),
  ];
  return {
    kind: "payment_reminder",
    locale: c.customer.preferredLocale,
    phone: contact?.phone ?? null,
    facts,
    template: (t, sender, company) =>
      t(overdue.length > 0 ? "drafts.payment" : "drafts.paymentDue", {
        name: contact?.name ?? c.customer.name,
        sender,
        company,
        amount: formatINR(overdue.length > 0 ? c.balance.overdue : c.balance.outstanding),
        count: overdue.length,
        days: c.balance.oldestDays,
        invoices: overdue.slice(0, 3).map((i) => i.invoiceRef).join(", "),
        promise: promise ? t("drafts.paymentPromise", { amount: formatINR(promise.amount), date: formatDay(promise.promisedOn) }) : "",
      }),
  };
}

/** AI-04 / ENQ-08: draft a follow-up or payment reminder for a person to edit and send themselves. */
export async function draftMessage(_prev: DraftState, f: FormData): Promise<DraftState> {
  const { t } = await getTranslator();
  const fail = (key: MessageKey): DraftState => ({ error: t(key), nonce: Date.now() });
  const session = await getSession();
  const kind = String(f.get("kind") ?? "");
  const id = String(f.get("id") ?? "");
  if (!session.demo && !UUID.test(id)) return fail("common.unexpectedError");

  const prepared = kind === "payment_reminder" ? await preparePayment(session, id) : kind === "enquiry_follow_up" ? await prepareEnquiry(session, id) : null;
  if (!prepared) return fail("common.noAccess");

  const supabase = session.demo ? null : await createSupabaseServerClient();
  if (supabase) {
    const { data: used } = await supabase.rpc("my_ai_usage_last_hour", { p_tenant: session.tenant.id, p_feature: "draft" });
    if (Number(used ?? 0) >= DRAFTS_PER_HOUR) return fail("drafts.limit");
  }

  const sender = session.user.name.split(/\s+/)[0] || session.user.name;
  const input: DraftInput = { kind: prepared.kind, facts: prepared.facts, language: prepared.locale, company: session.tenant.name, sender };
  const template = new TemplateDrafter(() => prepared.template(createTranslator(prepared.locale), sender, session.tenant.name));
  const engine: Drafter = !session.demo && anthropicConfigured() ? new AnthropicDrafter() : template;
  let result = await engine.draft(input);

  if (supabase) {
    await supabase.rpc("log_ai_request", {
      p_tenant: session.tenant.id,
      p: {
        feature: "draft", provider: result.provider, model: result.model, latency_ms: result.latencyMs, input_tokens: result.inputTokens,
        output_tokens: result.outputTokens, status: result.status, error: result.error, sources: [{ tool: prepared.kind, from: null, to: null }],
      },
    });
  }
  // If the AI cannot help, the template still gives the person something to start from.
  if (result.status !== "ok" || !result.text) result = await template.draft(input);
  return { ok: true, text: result.text ?? "", phone: prepared.phone, ai: result.provider === "anthropic", nonce: Date.now() };
}
