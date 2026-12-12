/** Line-editor data shapes, shared by server pages and the client editor. */
export type EditorItem = { id: string; name: string; unit: string; hsn: string | null; gstRate: number; defaultRate: number | null };
export type EditorLine = { itemId: string | null; description: string; hsn: string | null; qty: string; unit: string; rate: string; discount: string; gst: string };

export const toRupees = (paise: number) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));
export const lineFromDoc = (l: { itemId: string | null; description: string; hsn: string | null; qty: number; unit: string; ratePaise: number; discountPct: number; gstRate: number }): EditorLine => ({
  itemId: l.itemId,
  description: l.description,
  hsn: l.hsn,
  qty: String(l.qty),
  unit: l.unit,
  rate: toRupees(l.ratePaise),
  discount: String(l.discountPct),
  gst: String(l.gstRate),
});
