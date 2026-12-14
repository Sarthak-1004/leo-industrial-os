import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { Suspense } from "react";
import { PurchaseOrderDocument, type PoDoc } from "@/components/purchasing/po-document";
import { createTranslator, type Locale } from "@/i18n/config";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { isDemoMode } from "@/lib/supabase/env";

export const metadata = { title: "Purchase order", robots: { index: false, follow: false } };

type Row = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));

const DEMO: PoDoc = {
  number: "PO/2026-27/0031", status: "sent", orderDate: "2026-12-03", expectedDate: "2026-12-10", terms: "Delivery at our Ankleshwar godown. Payment 30 days.",
  company: { name: "Ankleshwar ChemWorks (demo)", legalName: null, gstin: "24AABCA4821K1ZX", address: "GIDC Ankleshwar, Gujarat" },
  supplier: { name: "Gujarat Alkalies Traders", gstin: "24AAACG1234F1Z5", address: "GIDC Dahej" },
  lines: [{ description: "Caustic Soda Lye 48%", hsn: "2815", qty: 4000, unit: "kg", ratePaise: 2850, discountPct: 0, gstRate: 18, taxablePaise: 11400000 }],
  totals: { subtotal: 11400000, discount: 0, taxable: 11400000, cgst: 1026000, sgst: 1026000, igst: 0, total: 13452000, interstate: false },
};

function toDoc(r: Row): PoDoc {
  return {
    number: String(r.number), status: String(r.status), orderDate: String(r.order_date), expectedDate: s(r.expected_date), terms: s(r.terms),
    company: { name: String(r.company), legalName: s(r.company_legal_name), gstin: s(r.company_gstin), address: s(r.company_address) },
    supplier: { name: String(r.supplier), gstin: s(r.supplier_gstin), address: s(r.supplier_address) },
    lines: ((r.lines ?? []) as Row[]).map((l) => ({ description: String(l.description), hsn: s(l.hsn), qty: n(l.qty), unit: String(l.unit), ratePaise: n(l.rate_paise), discountPct: n(l.discount_pct), gstRate: n(l.gst_rate), taxablePaise: n(l.taxable_paise) })),
    totals: { subtotal: n(r.subtotal_paise), discount: n(r.discount_paise), taxable: n(r.taxable_paise), cgst: n(r.cgst_paise), sgst: n(r.sgst_paise), igst: n(r.igst_paise), total: n(r.total_paise), interstate: Boolean(r.interstate) },
    taxDisplay: r.tax_display === "summary" ? "summary" : "detailed",
  };
}

/** PUR-06: the supplier's view of a purchase order behind an expiring link; views are logged. */
export default function PublicPurchaseOrderPage(props: PageProps<"/po/[token]">) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-canvas" />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/po/[token]">) {
  const { token } = await params;
  let doc: PoDoc | null = null;
  if (isDemoMode()) doc = DEMO;
  else if (/^[A-Za-z0-9_-]{43}$/.test(token)) {
    const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim();
    const ipHash = ip ? createHash("sha256").update(`${new Date().toISOString().slice(0, 10)}:${ip}`).digest("hex") : null;
    const { data } = await createSupabaseAnonClient().rpc("public_purchase_order", { p_token: token, p_ip_hash: ipHash });
    doc = data ? toDoc(data as Row) : null;
  }
  // Suppliers read English by default; the PO is a commercial document.
  const locale: Locale = "en";
  const t = createTranslator(locale);
  if (!doc) {
    return (
      <main lang={locale} className="flex min-h-screen items-center justify-center bg-canvas p-md">
        <p className="max-w-md rounded-card border border-border bg-surface p-lg text-center text-body-md">{t("statement.invalid")}</p>
      </main>
    );
  }
  return (
    <main lang={locale} className="min-h-screen bg-canvas p-md">
      <div className="mx-auto flex max-w-4xl flex-col gap-md">
        <PurchaseOrderDocument doc={doc} t={t} />
        <p className="text-center text-label-sm text-text-muted">{t("statement.poweredBy")}</p>
      </div>
    </main>
  );
}
