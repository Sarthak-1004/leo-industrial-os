/**
 * Same arithmetic as app.price_line / app.document_totals in the database, for live previews.
 * The database recalculates on save and is the only source of stored totals.
 */
/** GST rates an item may carry: the same set as the items.gst_rate check in the database. */
export const GST_RATES = ["0", "0.1", "0.25", "1.5", "3", "5", "12", "18", "28"] as const;

export type PricedInput = { qty: number; ratePaise: number; discountPct: number; gstRate: number };

/** Postgres round(): half away from zero. */
const round = (x: number) => Math.sign(x) * Math.round(Math.abs(x));

export function priceLine({ qty, ratePaise, discountPct, gstRate }: PricedInput) {
  const gross = round(round(qty * 1000) / 1000 * ratePaise);
  const taxable = round((gross * (100 - discountPct)) / 100);
  const tax = round((taxable * gstRate) / 100);
  return { gross, taxable, tax };
}

export function documentTotals(lines: PricedInput[], interstate: boolean) {
  let subtotal = 0, taxable = 0, cgst = 0, sgst = 0, igst = 0;
  for (const l of lines) {
    const p = priceLine(l);
    subtotal += p.gross;
    taxable += p.taxable;
    if (interstate) igst += p.tax;
    else {
      cgst += Math.floor(p.tax / 2);
      sgst += p.tax - Math.floor(p.tax / 2);
    }
  }
  return { subtotal, discount: subtotal - taxable, taxable, cgst, sgst, igst, total: taxable + cgst + sgst + igst };
}
