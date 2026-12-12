import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { Suspense } from "react";
import { createTranslator, isLocale, type Locale } from "@/i18n/config";
import { formatDay, formatINR, formatNumber } from "@/lib/format";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { isDemoMode } from "@/lib/supabase/env";
import { upiLink } from "@/lib/whatsapp/upi";

export const metadata = { title: "Customer account", robots: { index: false, follow: false } };

type Portal = {
  company: string; company_gstin: string | null; company_address: string | null; upi_vpa: string | null; upi_payee_name: string;
  customer: string; customer_gstin: string | null; locale: string; today: string; expires_at: string;
  invoices: { ref: string; date: string; due: string; amount_paise: number; balance_paise: number; days_overdue: number }[];
  payments: { date: string; amount_paise: number; mode: string; reference: string | null }[];
  orders: { number: string; status: string; order_date: string; requested_date: string | null; total_paise: number; customer_po_ref: string | null; lines: { description: string; qty: number; unit: string; dispatched: number }[] | null }[];
  quotations: { number: string; version: number; status: string; quote_date: string; valid_until: string; total_paise: number }[];
};

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const DEMO: Portal = {
  company: "Ankleshwar ChemWorks (demo)", company_gstin: "24AABCA4821K1ZX", company_address: "GIDC Ankleshwar, Gujarat",
  upi_vpa: "ankleshwarchem@hdfcbank", upi_payee_name: "Ankleshwar ChemWorks", customer: "Mehta Industrial Traders", customer_gstin: null,
  locale: "en", today: day(0), expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
  invoices: [{ ref: "INV-2026-0912", date: day(-80), due: day(-50), amount_paise: 3_40_000_00, balance_paise: 2_10_000_00, days_overdue: 50 }],
  payments: [{ date: day(-12), amount_paise: 1_30_000_00, mode: "neft_rtgs", reference: "UTR88123" }],
  orders: [{ number: "SO/2026-27/0412", status: "partially_dispatched", order_date: day(-6), requested_date: day(-2), total_paise: 1_67_560_00, customer_po_ref: "MIT/26-27/118",
    lines: [{ description: "Sulphuric Acid 98% (HDPE Drums)", qty: 10000, unit: "kg", dispatched: 6000 }] }],
  quotations: [{ number: "QT/2026-27/0071", version: 1, status: "accepted", quote_date: day(-8), valid_until: day(7), total_paise: 1_67_560_00 }],
};

/** Customer portal: one expiring, revocable link with the customer's own account; views are logged. */
export default function PortalPage(props: PageProps<"/p/[token]">) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-canvas" />}>
      <Content {...props} />
    </Suspense>
  );
}

async function load(token: string): Promise<Portal | null> {
  if (isDemoMode()) return DEMO;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim();
  const ipHash = ip ? createHash("sha256").update(`${new Date().toISOString().slice(0, 10)}:${ip}`).digest("hex") : null;
  const { data } = await createSupabaseAnonClient().rpc("public_portal", { p_token: token, p_ip_hash: ipHash });
  return (data as Portal | null) ?? null;
}

async function Content({ params }: PageProps<"/p/[token]">) {
  const { token } = await params;
  const p = await load(token);
  const locale: Locale = p && isLocale(p.locale) ? p.locale : "en";
  const t = createTranslator(locale);
  if (!p) {
    return (
      <main lang={locale} className="flex min-h-screen items-center justify-center bg-canvas p-md">
        <p className="max-w-md rounded-card border border-border bg-surface p-lg text-center text-body-md">{t("statement.invalid")}</p>
      </main>
    );
  }
  const total = p.invoices.reduce((a, i) => a + Number(i.balance_paise), 0);
  const pay = p.upi_vpa && total > 0 ? upiLink({ vpa: p.upi_vpa, payeeName: p.upi_payee_name, amountPaise: total, note: p.customer.slice(0, 40) }) : null;
  const section = "flex flex-col gap-sm rounded-card border border-border bg-surface p-md";
  const none = <p className="text-body-sm text-text-muted">{t("portal.none")}</p>;
  return (
    <main lang={locale} className="min-h-screen bg-canvas p-md">
      <div className="mx-auto flex max-w-2xl flex-col gap-md">
        <header className="rounded-card border border-border bg-surface p-md">
          <p className="text-label-md text-text-muted">{p.company}{p.company_gstin ? ` · GSTIN ${p.company_gstin}` : ""}</p>
          <h1 className="text-headline-md">{t("portal.title", { company: p.company })}</h1>
          <p className="text-body-md font-medium">{p.customer}</p>
          <div className="mt-sm flex flex-wrap items-center justify-between gap-sm">
            <div>
              <p className="text-label-md text-text-muted">{t("portal.total")}</p>
              <p className="text-headline-md tabular-nums">{formatINR(total)}</p>
            </div>
            {pay && <a href={pay} className="inline-flex items-center justify-center rounded-md bg-kesarix-orange px-md py-sm text-label-lg font-semibold text-on-kesarix-orange">{t("portal.pay")}</a>}
          </div>
        </header>

        <section className={section}>
          <h2 className="text-title-md">{t("portal.invoices")}</h2>
          {p.invoices.length === 0 ? none : (
            <ul className="divide-y divide-border">
              {p.invoices.map((i) => (
                <li key={i.ref} className="flex items-center justify-between gap-sm py-sm text-body-sm">
                  <span>
                    <span className="font-mono">{i.ref}</span>
                    <span className={`block text-label-md ${i.days_overdue > 0 ? "text-danger-text" : "text-text-muted"}`}>
                      {i.days_overdue > 0 ? t("portal.overdueDays", { days: i.days_overdue }) : t("portal.due", { date: formatDay(i.due) })}
                    </span>
                  </span>
                  <span className="tabular-nums">{formatINR(Number(i.balance_paise))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={section}>
          <h2 className="text-title-md">{t("portal.orders")}</h2>
          {p.orders.length === 0 ? none : p.orders.map((o) => (
            <div key={o.number} className="rounded-md bg-surface-subtle p-sm text-body-sm">
              <p className="flex flex-wrap justify-between gap-sm font-medium">
                <span className="font-mono">{o.number}</span>
                <span>{t(`sales.orderStatus.${o.status as "confirmed"}`)}</span>
              </p>
              <p className="text-label-md text-text-muted">{formatDay(o.order_date)}{o.customer_po_ref ? ` · ${o.customer_po_ref}` : ""} · {formatINR(Number(o.total_paise))}</p>
              <ul className="mt-xs">
                {(o.lines ?? []).map((l, k) => (
                  <li key={k} className="text-label-md">
                    {l.description}: {t("portal.ordered")} {formatNumber(Number(l.qty))} {l.unit} · {t("portal.dispatched")} {formatNumber(Number(l.dispatched))}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section className={section}>
          <h2 className="text-title-md">{t("portal.quotations")}</h2>
          {p.quotations.length === 0 ? none : (
            <ul className="divide-y divide-border">
              {p.quotations.map((q) => (
                <li key={`${q.number}v${q.version}`} className="flex items-center justify-between gap-sm py-sm text-body-sm">
                  <span>
                    <span className="font-mono">{q.number} v{q.version}</span>
                    <span className="block text-label-md text-text-muted">{t(`sales.quoteStatus.${q.status as "sent"}`)} · {t("portal.validUntil", { date: formatDay(q.valid_until) })}</span>
                  </span>
                  <span className="tabular-nums">{formatINR(Number(q.total_paise))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={section}>
          <h2 className="text-title-md">{t("portal.payments")}</h2>
          {p.payments.length === 0 ? none : (
            <ul className="divide-y divide-border">
              {p.payments.map((r, k) => (
                <li key={k} className="flex items-center justify-between gap-sm py-sm text-body-sm">
                  <span>{formatDay(r.date)} · {t(`payment.modes.${r.mode as "upi"}`)}{r.reference ? ` · ${r.reference}` : ""}</span>
                  <span className="tabular-nums">{formatINR(Number(r.amount_paise))}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <p className="text-center text-label-sm text-text-muted">{t("portal.expires", { date: formatDay(p.expires_at.slice(0, 10)) })} · {t("statement.poweredBy")}</p>
      </div>
    </main>
  );
}
