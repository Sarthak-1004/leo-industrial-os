"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import { formatDay, formatINR } from "@/lib/format";
import { fetchPriceMemory, type PriceMemory } from "@/lib/sales/actions";
import { documentTotals, GST_RATES, priceLine } from "@/lib/sales/pricing";
import { parseRupeesToPaise } from "@/lib/validation";
import { type EditorItem, type EditorLine, toRupees } from "@/lib/sales/lines";
import { TotalsBlock } from "./totals";

export type { EditorItem, EditorLine } from "@/lib/sales/lines";

const blank = (): EditorLine => ({ itemId: null, description: "", hsn: null, qty: "", unit: "kg", rate: "", discount: "0", gst: "18" });

const cell = "w-full rounded-sm border border-border-strong bg-surface px-xs py-xs text-body-sm tabular-nums outline-none focus:border-kesarix-orange";

/**
 * Line items for quotations and orders. Writes a hidden `lines` JSON field; totals shown here are
 * a preview with the same rounding as the database, which recalculates on save.
 */
export function LineEditor({ items, customerId, interstate, initial, labels, totalsLabels }: {
  items: EditorItem[];
  customerId: string | null;
  interstate: boolean;
  initial: EditorLine[];
  labels: Messages["sales"]["lines"];
  totalsLabels: Parameters<typeof TotalsBlock>[0]["labels"];
}) {
  const [lines, setLines] = useState<EditorLine[]>(initial.length ? initial : [blank()]);
  const [memoryFor, setMemoryFor] = useState<number | null>(null);
  const [memory, setMemory] = useState<PriceMemory | null>(null);
  const [loadingMemory, startMemory] = useTransition();
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const update = (i: number, patch: Partial<EditorLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const parsed = lines.map((l) => ({
    qty: Number(l.qty) || 0,
    ratePaise: parseRupeesToPaise(l.rate) ?? 0,
    discountPct: Math.min(100, Math.max(0, Number(l.discount) || 0)),
    gstRate: Number(l.gst) || 0,
  }));
  const totals = documentTotals(parsed, interstate);
  const payload = JSON.stringify(
    lines
      .map((l, i) => ({ item_id: l.itemId, description: l.description, hsn: l.hsn, qty: parsed[i].qty, unit: l.unit, rate_paise: parsed[i].ratePaise, discount_pct: parsed[i].discountPct, gst_rate: parsed[i].gstRate }))
      .filter((l) => l.description || l.item_id),
  );

  const activeItem = memoryFor !== null ? lines[memoryFor]?.itemId : null;
  useEffect(() => {
    if (!activeItem || !customerId) return;
    startMemory(async () => setMemory(await fetchPriceMemory(customerId, activeItem)));
  }, [activeItem, customerId]);

  return (
    <div className="flex flex-col gap-md">
      <input type="hidden" name="lines" value={payload} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-left">
          <thead className="border-b border-border text-label-md text-text-muted">
            <tr>
              <th className="py-xs pr-sm">{labels.item}</th>
              <th className="w-24 py-xs pr-sm">{labels.qty}</th>
              <th className="w-20 py-xs pr-sm">{labels.unit}</th>
              <th className="w-28 py-xs pr-sm">{labels.rate}</th>
              <th className="w-20 py-xs pr-sm">{labels.discount}</th>
              <th className="w-20 py-xs pr-sm">{labels.gst}</th>
              <th className="w-32 py-xs pr-sm text-right">{labels.amount}</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {lines.map((l, i) => (
              <tr key={i} className="align-top">
                <td className="py-sm pr-sm">
                  <select
                    aria-label={labels.item}
                    value={l.itemId ?? ""}
                    onChange={(e) => {
                      const item = byId.get(e.target.value);
                      update(i, item
                        ? { itemId: item.id, description: item.name, hsn: item.hsn, unit: item.unit, gst: String(item.gstRate), rate: l.rate || (item.defaultRate !== null ? toRupees(item.defaultRate) : "") }
                        : { itemId: null });
                      setMemoryFor(item ? i : null);
                    }}
                    className={cell}
                  >
                    <option value="">{labels.pickItem}</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                  <input aria-label={labels.description} value={l.description} onChange={(e) => update(i, { description: e.target.value })} className={`${cell} mt-xs`} placeholder={labels.description} maxLength={300} />
                  {l.hsn && <span className="text-label-sm text-text-muted">HSN {l.hsn}</span>}
                  {l.itemId && customerId && (
                    <button type="button" onClick={() => setMemoryFor(memoryFor === i ? null : i)} className="mt-xs flex items-center gap-xs text-label-sm text-info">
                      <Icon name="history" className="text-[14px]" />
                      {labels.priceMemory}
                    </button>
                  )}
                  {memoryFor === i && l.itemId && (
                    <div className="mt-xs rounded-sm bg-info-tint p-xs text-label-md text-info-text" aria-live="polite">
                      {loadingMemory ? "…" : !memory || (memory.customer.length === 0 && !memory.any && !memory.list) ? labels.noHistory : (
                        <>
                          {memory.list && <p className="font-medium">{fill(labels.listPrice, { list: memory.list.price_list, rate: `${formatINR(memory.list.rate_paise)}/${memory.list.unit}` })}</p>}
                          {memory.customer.length > 0 && <p>{fill(labels.lastToCustomer, { rates: memory.customer.map((m) => `${formatINR(m.rate_paise)}/${m.unit} (${formatDay(m.on_date)})`).join(" · ") })}</p>}
                          {memory.any && <p>{fill(labels.lastToAny, { rate: `${formatINR(memory.any.rate_paise)}/${memory.any.unit}`, customer: memory.any.customer })}</p>}
                        </>
                      )}
                    </div>
                  )}
                </td>
                <td className="py-sm pr-sm"><input aria-label={labels.qty} inputMode="decimal" value={l.qty} onChange={(e) => update(i, { qty: e.target.value })} className={cell} /></td>
                <td className="py-sm pr-sm"><input aria-label={labels.unit} value={l.unit} onChange={(e) => update(i, { unit: e.target.value })} className={cell} maxLength={12} /></td>
                <td className="py-sm pr-sm"><input aria-label={labels.rate} inputMode="decimal" value={l.rate} onChange={(e) => update(i, { rate: e.target.value })} className={cell} /></td>
                <td className="py-sm pr-sm"><input aria-label={labels.discount} inputMode="decimal" value={l.discount} onChange={(e) => update(i, { discount: e.target.value })} className={cell} /></td>
                <td className="py-sm pr-sm">
                  <select aria-label={labels.gst} value={l.gst} onChange={(e) => update(i, { gst: e.target.value })} className={cell}>
                    {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
                  </select>
                </td>
                <td className="py-sm pr-sm text-right text-body-sm tabular-nums">{formatINR(priceLine(parsed[i]).taxable)}</td>
                <td className="py-sm">
                  <button type="button" aria-label={labels.remove} onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [blank()])} className="text-text-muted hover:text-danger-text">
                    <Icon name="close" className="text-[18px]" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <Button icon="add" onClick={() => setLines([...lines, blank()])}>{labels.add}</Button>
      </div>
      <div className="ml-auto w-full max-w-sm">
        <TotalsBlock totals={{ ...totals, interstate }} labels={totalsLabels} />
        <p className="mt-xs text-label-sm text-text-muted">{labels.estimate}</p>
      </div>
    </div>
  );
}
