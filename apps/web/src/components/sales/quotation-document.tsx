import type { Translate } from "@/i18n/config";
import { formatDay, formatINR, formatNumber } from "@/lib/format";
import { TotalsBlock } from "./totals";

export type QuotationDoc = {
  number: string;
  version: number;
  status: string;
  quoteDate: string;
  validUntil: string;
  terms: string | null;
  company: { name: string; legalName: string | null; gstin: string | null; address: string | null };
  customer: { name: string; gstin: string | null; address: string | null };
  lines: { description: string; hsn: string | null; qty: number; unit: string; ratePaise: number; discountPct: number; gstRate: number; taxablePaise: number }[];
  totals: { subtotal: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; total: number; interstate: boolean };
  /** PLAT-05: the company's choice; detailed when absent. */
  taxDisplay?: "detailed" | "summary";
};

/** QUO-05: the printable quotation (also the "PDF" via the browser's Save as PDF). */
export function QuotationDocument({ doc, t }: { doc: QuotationDoc; t: Translate }) {
  return (
    <article className="flex flex-col gap-md rounded-card border border-border bg-surface p-lg print:border-0 print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-md border-b border-border pb-md">
        <div>
          <p className="text-title-md">{doc.company.legalName ?? doc.company.name}</p>
          {doc.company.gstin && <p className="font-mono text-mono-sm">GSTIN {doc.company.gstin}</p>}
          {doc.company.address && <p className="max-w-xs text-body-sm text-text-muted">{doc.company.address}</p>}
        </div>
        <div className="text-right">
          <p className="text-headline-md">{t("sales.quotations.colNumber")}</p>
          <p className="font-mono text-mono-sm">{doc.number} · v{doc.version}</p>
          <p className="text-body-sm">{t("sales.quotations.quoteDate")}: {formatDay(doc.quoteDate)}</p>
          <p className="text-body-sm">{t("sales.quotations.validUntil")}: {formatDay(doc.validUntil)}</p>
        </div>
      </header>
      <section>
        <p className="text-label-md text-text-muted">{t("statement.to")}</p>
        <p className="text-body-md font-medium">{doc.customer.name}</p>
        {doc.customer.gstin && <p className="font-mono text-mono-sm">GSTIN {doc.customer.gstin}</p>}
        {doc.customer.address && <p className="max-w-sm text-body-sm text-text-muted">{doc.customer.address}</p>}
      </section>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-body-sm">
          <thead className="border-b border-border text-label-md text-text-muted">
            <tr>
              <th className="py-xs pr-sm">#</th>
              <th className="py-xs pr-sm">{t("sales.lines.description")}</th>
              <th className="py-xs pr-sm text-right">{t("sales.lines.qty")}</th>
              <th className="py-xs pr-sm text-right">{t("sales.lines.rate")}</th>
              <th className="py-xs pr-sm text-right">{t("sales.lines.discount")}</th>
              <th className="py-xs pr-sm text-right">{t("sales.lines.gst")}</th>
              <th className="py-xs text-right">{t("sales.lines.amount")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {doc.lines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="py-xs pr-sm text-text-muted">{i + 1}</td>
                <td className="py-xs pr-sm">{l.description}{l.hsn && <span className="block text-label-sm text-text-muted">HSN {l.hsn}</span>}</td>
                <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.qty)} {l.unit}</td>
                <td className="py-xs pr-sm text-right tabular-nums">{formatINR(l.ratePaise)}</td>
                <td className="py-xs pr-sm text-right tabular-nums">{l.discountPct ? `${l.discountPct}%` : "—"}</td>
                <td className="py-xs pr-sm text-right tabular-nums">{l.gstRate}%</td>
                <td className="py-xs text-right tabular-nums">{formatINR(l.taxablePaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ml-auto w-full max-w-sm">
        <TotalsBlock
          totals={doc.totals}
          taxDisplay={doc.taxDisplay}
          labels={{ subtotal: t("sales.lines.subtotal"), discountTotal: t("sales.lines.discountTotal"), taxable: t("sales.lines.taxable"), cgst: t("sales.lines.cgst"), sgst: t("sales.lines.sgst"), igst: t("sales.lines.igst"), total: t("sales.lines.total"), inWords: t("sales.lines.inWords"), gst: t("documents.gst") }}
        />
      </div>
      {doc.terms && (
        <section>
          <p className="text-label-md text-text-muted">{t("sales.quotations.terms")}</p>
          <p className="whitespace-pre-wrap text-body-sm">{doc.terms}</p>
        </section>
      )}
    </article>
  );
}
