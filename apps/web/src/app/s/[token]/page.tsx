import { createHash } from "node:crypto";
import { headers } from "next/headers";
import QRCode from "qrcode";
import { Suspense } from "react";
import { createTranslator, isLocale, type Locale } from "@/i18n/config";
import { formatDay, formatINR } from "@/lib/format";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { isDemoMode } from "@/lib/supabase/env";
import { upiLink } from "@/lib/whatsapp/upi";
import { PrintButton } from "@/components/ui/print-button";

export const metadata = { title: "Statement", robots: { index: false, follow: false } };

type Statement = {
  company: string;
  company_gstin: string | null;
  company_address: string | null;
  upi_vpa: string | null;
  upi_payee_name: string;
  customer: string;
  customer_gstin: string | null;
  locale: string;
  today: string;
  expires_at: string;
  invoices: { ref: string; date: string; due: string; amount_paise: number; balance_paise: number; days_overdue: number }[];
};

const DEMO: Statement = {
  company: "Ankleshwar ChemWorks (demo)",
  company_gstin: "24AABCA4821K1ZX",
  company_address: "GIDC Ankleshwar, Gujarat",
  upi_vpa: "ankleshwarchem@hdfcbank",
  upi_payee_name: "Ankleshwar ChemWorks",
  customer: "Patel Chemicals",
  customer_gstin: "24AABCP9124M1Z8",
  locale: "en",
  today: new Date().toISOString().slice(0, 10),
  expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  invoices: [
    { ref: "INV-2026-0891", date: "2026-09-06", due: "2026-10-06", amount_paise: 285_000_00, balance_paise: 185_000_00, days_overdue: 67 },
    { ref: "INV-2026-0944", date: "2026-09-28", due: "2026-10-28", amount_paise: 140_000_00, balance_paise: 140_000_00, days_overdue: 45 },
  ],
};

/** COL-08: public statement + UPI pay page behind an unguessable, expiring, revocable link. */
export default function StatementPage(props: PageProps<"/s/[token]">) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-canvas" />}>
      <StatementContent {...props} />
    </Suspense>
  );
}

async function load(token: string): Promise<Statement | null> {
  if (isDemoMode()) return DEMO;
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim();
  // Views are logged with a daily-salted hash, never the raw IP address.
  const ipHash = ip ? createHash("sha256").update(`${new Date().toISOString().slice(0, 10)}:${ip}`).digest("hex") : null;
  const { data } = await createSupabaseAnonClient().rpc("public_statement", { p_token: token, p_ip_hash: ipHash });
  return (data as Statement | null) ?? null;
}

async function StatementContent({ params }: PageProps<"/s/[token]">) {
  const { token } = await params;
  const s = /^[A-Za-z0-9_-]{43}$/.test(token) || isDemoMode() ? await load(token) : null;
  const locale: Locale = s && isLocale(s.locale) ? s.locale : "en";
  const t = createTranslator(locale);

  if (!s) {
    return (
      <main lang={locale} className="flex min-h-screen items-center justify-center bg-canvas p-md">
        <p className="max-w-md rounded-card border border-border bg-surface p-lg text-center text-body-md">{t("statement.invalid")}</p>
      </main>
    );
  }

  const total = s.invoices.reduce((sum, i) => sum + i.balance_paise, 0);
  const overdue = s.invoices.filter((i) => i.days_overdue > 0).reduce((sum, i) => sum + i.balance_paise, 0);
  const pay = s.upi_vpa && total > 0 ? upiLink({ vpa: s.upi_vpa, payeeName: s.upi_payee_name, amountPaise: total, note: `${s.customer}`.slice(0, 40) }) : null;
  const qr = pay ? await QRCode.toString(pay, { type: "svg", margin: 1, width: 192, errorCorrectionLevel: "M" }) : null;

  return (
    <main lang={locale} className="min-h-screen bg-canvas p-md print:bg-white lg:p-lg">
      <div className="mx-auto flex max-w-3xl flex-col gap-md">
        <header className="flex flex-col gap-sm rounded-card border border-border bg-surface p-md">
          <h1 className="text-headline-lg">{t("statement.title")}</h1>
          <div className="grid gap-md text-body-sm sm:grid-cols-2">
            <div>
              <p className="text-label-md text-text-muted">{t("statement.from")}</p>
              <p className="font-medium">{s.company}</p>
              {s.company_gstin && <p className="font-mono text-mono-sm">GSTIN {s.company_gstin}</p>}
              {s.company_address && <p className="text-text-muted">{s.company_address}</p>}
            </div>
            <div>
              <p className="text-label-md text-text-muted">{t("statement.to")}</p>
              <p className="font-medium">{s.customer}</p>
              {s.customer_gstin && <p className="font-mono text-mono-sm">GSTIN {s.customer_gstin}</p>}
              <p className="text-text-muted">{t("statement.asOn", { date: formatDay(s.today) })}</p>
            </div>
          </div>
        </header>

        <section className="grid gap-md sm:grid-cols-2">
          <div className="rounded-card border border-border bg-surface p-md">
            <p className="text-label-md text-text-muted">{t("statement.total")}</p>
            <p className="text-display-md tabular-nums">{formatINR(total)}</p>
            {overdue > 0 && <p className="text-label-md text-danger-text">{t("statement.overdue")}: {formatINR(overdue)}</p>}
          </div>
          {pay && qr && (
            <div className="flex items-center gap-md rounded-card border border-border bg-surface p-md">
              <div className="h-24 w-24 shrink-0 [&_svg]:h-full [&_svg]:w-full" aria-hidden="true" dangerouslySetInnerHTML={{ __html: qr }} />
              <div className="flex flex-col gap-xs">
                <a href={pay} className="inline-flex items-center justify-center rounded-md bg-kesarix-orange px-md py-sm text-label-lg font-semibold text-on-kesarix-orange print:hidden">
                  {t("statement.pay", { amount: formatINR(total) })}
                </a>
                <p className="text-label-md text-text-muted">{t("statement.scan")}</p>
                <p className="font-mono text-mono-sm">{t("statement.upiId")}: {s.upi_vpa}</p>
              </div>
            </div>
          )}
        </section>

        {s.invoices.length === 0 ? (
          <p className="rounded-card border border-border bg-surface p-lg text-center text-body-md">{t("statement.none")}</p>
        ) : (
          <div className="overflow-x-auto rounded-card border border-border bg-surface">
            <table className="w-full border-collapse text-left text-body-sm">
              <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
                <tr>
                  <th className="px-md py-sm">{t("statement.cols.invoice")}</th>
                  <th className="px-md py-sm">{t("statement.cols.date")}</th>
                  <th className="px-md py-sm">{t("statement.cols.due")}</th>
                  <th className="px-md py-sm text-right">{t("statement.cols.amount")}</th>
                  <th className="px-md py-sm text-right">{t("statement.cols.balance")}</th>
                  <th className="px-md py-sm">{t("statement.cols.status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {s.invoices.map((i) => (
                  <tr key={`${i.ref}-${i.date}`}>
                    <td className="px-md py-sm font-mono text-mono-sm">{i.ref}</td>
                    <td className="px-md py-sm font-mono text-mono-sm">{formatDay(i.date)}</td>
                    <td className="px-md py-sm font-mono text-mono-sm">{formatDay(i.due)}</td>
                    <td className="px-md py-sm text-right tabular-nums">{formatINR(i.amount_paise)}</td>
                    <td className="px-md py-sm text-right font-semibold tabular-nums">{formatINR(i.balance_paise)}</td>
                    <td className={`px-md py-sm ${i.days_overdue > 0 ? "text-danger-text" : "text-text-muted"}`}>
                      {i.days_overdue > 0 ? t("statement.daysOverdue", { days: i.days_overdue }) : t("statement.notDue")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-sm text-label-md text-text-muted">
          <span>{pay ? t("statement.afterPaying") : ""}</span>
          <PrintButton label={t("statement.print")} />
        </footer>
        <p className="text-center text-label-sm text-text-muted">
          {t("statement.validUntil", { date: formatDay(s.expires_at) })} · {t("statement.poweredBy")}
        </p>
      </div>
    </main>
  );
}
