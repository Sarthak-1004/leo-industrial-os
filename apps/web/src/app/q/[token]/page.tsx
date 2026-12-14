import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { Suspense } from "react";
import { QuotationDocument, type QuotationDoc } from "@/components/sales/quotation-document";
import { PrintButton } from "@/components/ui/print-button";
import { createTranslator, isLocale, type Locale } from "@/i18n/config";
import { createSupabaseAnonClient } from "@/lib/supabase/anon";
import { isDemoMode } from "@/lib/supabase/env";

export const metadata = { title: "Quotation", robots: { index: false, follow: false } };

type Public = {
  number: string; version: number; status: string; quote_date: string; valid_until: string; terms: string | null; interstate: boolean;
  subtotal_paise: number; discount_paise: number; taxable_paise: number; cgst_paise: number; sgst_paise: number; igst_paise: number; total_paise: number;
  company: string; company_legal_name: string | null; company_gstin: string | null; company_address: string | null;
  customer: string; customer_gstin: string | null; customer_address: string | null; locale: string; tax_display?: string;
  lines: { description: string; hsn: string | null; qty: number; unit: string; rate_paise: number; discount_pct: number; gst_rate: number; taxable_paise: number }[];
};

/** QUO-08: public view of one quotation version behind an expiring, revocable link; views are logged. */
export default function PublicQuotationPage(props: PageProps<"/q/[token]">) {
  return (
    <Suspense fallback={<main className="min-h-screen bg-canvas" />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/q/[token]">) {
  const { token } = await params;
  let data: Public | null = null;
  if (!isDemoMode() && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim();
    const ipHash = ip ? createHash("sha256").update(`${new Date().toISOString().slice(0, 10)}:${ip}`).digest("hex") : null;
    const { data: d } = await createSupabaseAnonClient().rpc("public_quotation", { p_token: token, p_ip_hash: ipHash });
    data = (d as Public | null) ?? null;
  }
  const locale: Locale = data && isLocale(data.locale) ? data.locale : "en";
  const t = createTranslator(locale);
  if (!data) {
    return (
      <main lang={locale} className="flex min-h-screen items-center justify-center bg-canvas p-md">
        <p className="max-w-md rounded-card border border-border bg-surface p-lg text-center text-body-md">{t("statement.invalid")}</p>
      </main>
    );
  }
  const doc: QuotationDoc = {
    number: data.number, version: data.version, status: data.status, quoteDate: data.quote_date, validUntil: data.valid_until, terms: data.terms,
    company: { name: data.company, legalName: data.company_legal_name, gstin: data.company_gstin, address: data.company_address },
    customer: { name: data.customer, gstin: data.customer_gstin, address: data.customer_address },
    lines: data.lines.map((l) => ({ description: l.description, hsn: l.hsn, qty: Number(l.qty), unit: l.unit, ratePaise: l.rate_paise, discountPct: Number(l.discount_pct), gstRate: Number(l.gst_rate), taxablePaise: l.taxable_paise })),
    totals: { subtotal: data.subtotal_paise, discount: data.discount_paise, taxable: data.taxable_paise, cgst: data.cgst_paise, sgst: data.sgst_paise, igst: data.igst_paise, total: data.total_paise, interstate: data.interstate },
    taxDisplay: data.tax_display === "summary" ? "summary" : "detailed",
  };
  return (
    <main lang={locale} className="min-h-screen bg-canvas p-md print:bg-white lg:p-lg">
      <div className="mx-auto flex max-w-4xl flex-col gap-md">
        {data.status === "expired" && <p className="rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text">{t("sales.quoteStatus.expired")}</p>}
        <QuotationDocument doc={doc} t={t} />
        <div className="flex items-center justify-between text-label-md text-text-muted">
          <span>{t("statement.poweredBy")}</span>
          <PrintButton label={t("sales.quotations.print")} />
        </div>
      </div>
    </main>
  );
}
