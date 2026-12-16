import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { Suspense } from "react";
import { createTranslator, isLocale, type Locale } from "@/i18n/config";
import { formatDay, formatNumber } from "@/lib/format";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { isDemoMode } from "@/lib/supabase/env";

export const metadata = { title: "Order status", robots: { index: false, follow: false } };

type PublicOrder = {
  number: string; status: string; order_date: string; requested_date: string | null; customer_po_ref: string | null;
  company: string; customer: string; locale: string;
  lines: { description: string; qty: number; unit: string; dispatched: number }[];
  dispatches: { number: string; date: string; transporter: string | null; lr_number: string | null; vehicle_no: string | null; eway_bill_no: string | null }[];
  /** INV-10: COA / MSDS of the batches dispatched against this order. */
  documents?: { id: string; file_name: string; batch_no: string; item: string }[];
};

const DEMO: PublicOrder = {
  number: "SO/2026-27/0412", status: "partially_dispatched", order_date: "2026-12-08", requested_date: "2026-12-15", customer_po_ref: "MIT/26-27/118",
  company: "Ankleshwar ChemWorks (demo)", customer: "Mehta Industrial Traders", locale: "en",
  lines: [{ description: "Sulphuric Acid 98% (HDPE Drums)", qty: 10000, unit: "kg", dispatched: 6000 }, { description: "Caustic Soda Flakes 98%", qty: 2000, unit: "kg", dispatched: 0 }],
  dispatches: [{ number: "DC/2026-27/0101", date: "2026-12-10", transporter: "Shreeji Roadlines, Bharuch", lr_number: "LR-GJ16-90214", vehicle_no: "GJ-16-AV-7742", eway_bill_no: "141892045512" }],
};

/** ORD-08: public order status behind an expiring, revocable link; views are logged. */
export default function PublicOrderPage(props: PageProps<"/o/[token]">) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-canvas" />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/o/[token]">) {
  const { token } = await params;
  let o: PublicOrder | null = null;
  if (isDemoMode()) o = DEMO;
  else if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
    const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim();
    const ipHash = ip ? createHash("sha256").update(`${new Date().toISOString().slice(0, 10)}:${ip}`).digest("hex") : null;
    const { data } = await createSupabaseAnonClient().rpc("public_order", { p_token: token, p_ip_hash: ipHash });
    o = (data as PublicOrder | null) ?? null;
  }
  const locale: Locale = o && isLocale(o.locale) ? o.locale : "en";
  const t = createTranslator(locale);
  if (!o) {
    return (
      <main lang={locale} className="flex min-h-screen items-center justify-center bg-canvas p-md">
        <p className="max-w-md rounded-card border border-border bg-surface p-lg text-center text-body-md">{t("statement.invalid")}</p>
      </main>
    );
  }
  return (
    <main lang={locale} className="min-h-screen bg-canvas p-md">
      <div className="mx-auto flex max-w-xl flex-col gap-md">
        <header className="rounded-card border border-border bg-surface p-md">
          <p className="text-label-md text-text-muted">{o.company}</p>
          <h1 className="text-headline-md">{t("orderPublic.title")}</h1>
          <p className="font-mono text-mono-sm">{o.number}</p>
          <p className="mt-xs inline-block rounded-sm bg-info-tint px-sm py-xs text-label-md text-info-text">{t(`sales.orderStatus.${o.status as "confirmed"}`)}</p>
          <dl className="mt-sm grid grid-cols-2 gap-xs text-body-sm">
            <dt className="text-text-muted">{t("orderPublic.orderDate")}</dt><dd>{formatDay(o.order_date)}</dd>
            {o.requested_date && <><dt className="text-text-muted">{t("orderPublic.requiredBy")}</dt><dd>{formatDay(o.requested_date)}</dd></>}
            {o.customer_po_ref && <><dt className="text-text-muted">{t("orderPublic.poRef")}</dt><dd>{o.customer_po_ref}</dd></>}
          </dl>
        </header>
        <section className="rounded-card border border-border bg-surface p-md">
          <ul className="divide-y divide-border">
            {o.lines.map((l, i) => {
              const done = Number(l.dispatched);
              return (
                <li key={i} className="py-sm text-body-sm">
                  <p className="font-medium">{l.description}</p>
                  <p className="text-label-md text-text-muted">
                    {t("orderPublic.ordered")} {formatNumber(Number(l.qty))} {l.unit} · {t("orderPublic.dispatched")} {formatNumber(done)} · {t("orderPublic.pending")} {formatNumber(Math.max(Number(l.qty) - done, 0))}
                  </p>
                  <div className="mt-xs h-2 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
                    <div className="h-full bg-success" style={{ width: `${Math.min(100, (done / Number(l.qty)) * 100)}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="flex flex-col gap-sm rounded-card border border-border bg-surface p-md">
          <h2 className="text-title-md">{t("orderPublic.dispatches")}</h2>
          {o.dispatches.length === 0 ? <p className="text-body-sm text-text-muted">{t("orderPublic.none")}</p> : o.dispatches.map((d) => (
            <div key={d.number} className="rounded-md bg-surface-subtle p-sm text-body-sm">
              <p className="flex justify-between font-medium"><span className="font-mono">{d.number}</span><span>{formatDay(d.date)}</span></p>
              <dl className="grid grid-cols-2 gap-x-sm text-label-md">
                {d.transporter && <><dt className="text-text-muted">{t("orderPublic.transporter")}</dt><dd>{d.transporter}</dd></>}
                {d.lr_number && <><dt className="text-text-muted">{t("orderPublic.lr")}</dt><dd className="font-mono">{d.lr_number}</dd></>}
                {d.vehicle_no && <><dt className="text-text-muted">{t("orderPublic.vehicle")}</dt><dd className="font-mono">{d.vehicle_no}</dd></>}
                {d.eway_bill_no && <><dt className="text-text-muted">{t("orderPublic.eway")}</dt><dd className="font-mono">{d.eway_bill_no}</dd></>}
              </dl>
            </div>
          ))}
        </section>
        {(o.documents?.length ?? 0) > 0 && (
          <section className="flex flex-col gap-sm rounded-card border border-border bg-surface p-md">
            <h2 className="text-title-md">{t("admin.batchDocs.publicTitle")}</h2>
            <ul className="divide-y divide-border">
              {o.documents!.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-sm py-xs text-body-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{d.file_name}</span>
                    <span className="block text-label-md text-text-muted">{d.item} · {t("admin.batchDocs.batch", { batch: d.batch_no })}</span>
                  </span>
                  <a href={`/o/${token}/doc/${d.id}`} className="shrink-0 text-label-lg text-info hover:underline">{t("admin.batchDocs.download")}</a>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="text-center text-label-sm text-text-muted">{t("statement.poweredBy")}</p>
      </div>
    </main>
  );
}
