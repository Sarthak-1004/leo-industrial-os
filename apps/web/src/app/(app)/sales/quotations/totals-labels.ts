import type { Messages } from "@/i18n/messages/en";

export const totalsLabels = (m: Messages) => ({
  subtotal: m.sales.lines.subtotal,
  discountTotal: m.sales.lines.discountTotal,
  taxable: m.sales.lines.taxable,
  cgst: m.sales.lines.cgst,
  sgst: m.sales.lines.sgst,
  igst: m.sales.lines.igst,
  total: m.sales.lines.total,
  inWords: m.sales.lines.inWords,
});
