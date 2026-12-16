import { amountInWords, formatINR } from "@/lib/format";

export type TotalsLabels = { subtotal: string; discountTotal: string; taxable: string; cgst: string; sgst: string; igst: string; total: string; inWords: string; gst?: string };

/** QUO-01 breakdown: subtotal, discount, taxable, CGST/SGST or IGST, grand total, total in words. */
export function TotalsBlock({ totals, labels, taxDisplay = "detailed" }: {
  totals: { subtotal: number; discount: number; taxable: number; cgst: number; sgst: number; igst: number; total: number; interstate: boolean };
  labels: TotalsLabels;
  /** PLAT-05: the company may show one GST line instead of CGST/SGST/IGST. */
  taxDisplay?: "detailed" | "summary";
}) {
  const row = (label: string, value: number, strong = false) => (
    <div className={`flex justify-between gap-md ${strong ? "border-t border-border pt-sm text-title-md" : "text-body-sm"}`}>
      <dt className={strong ? "" : "text-text-muted"}>{label}</dt>
      <dd className="tabular-nums">{formatINR(value)}</dd>
    </div>
  );
  return (
    <dl className="flex flex-col gap-xs">
      {row(labels.subtotal, totals.subtotal)}
      {totals.discount > 0 && row(labels.discountTotal, -totals.discount)}
      {row(labels.taxable, totals.taxable)}
      {taxDisplay === "summary" ? row(labels.gst ?? "GST", totals.cgst + totals.sgst + totals.igst) : totals.interstate ? row(labels.igst, totals.igst) : (
        <>
          {row(labels.cgst, totals.cgst)}
          {row(labels.sgst, totals.sgst)}
        </>
      )}
      {row(labels.total, totals.total, true)}
      <p className="text-label-md text-text-muted">{labels.inWords.replace("{words}", amountInWords(totals.total))}</p>
    </dl>
  );
}
