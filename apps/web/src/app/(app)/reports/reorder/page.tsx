import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listReorder } from "@/lib/data/intelligence";
import { formatNumber } from "@/lib/format";

export const metadata = { title: "Reorder suggestions" };

/** INV-12: what to reorder, with the full calculation per item. Never creates a PO by itself. */
export default function ReorderPage(props: PageProps<"/reports/reorder">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/reports/reorder">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const all = params.f === "all";
  const rows = await listReorder(session, all);
  const cover = rows[0]?.coverDays ?? 30;
  const th = "px-md py-sm text-right";
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div className="max-w-3xl">
          <h1 className="text-headline-lg">{t("intel.reorder.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("intel.reorder.subtitle")}</p>
        </div>
        <Link href={all ? "/reports/reorder" : "/reports/reorder?f=all"} className="rounded-full border border-border bg-surface px-md py-xs text-label-lg text-text-muted hover:bg-surface-subtle">
          {all ? t("intel.reorder.showNeeded") : t("intel.reorder.showAll")}
        </Link>
      </div>
      <p className="rounded-md bg-info-tint px-md py-sm text-label-md text-info-text">{t("intel.reorder.formula", { cover })}</p>
      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("intel.reorder.none")}</Card>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left text-body-sm">
            <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
              <tr>
                <th className="px-md py-sm">{t("intel.reorder.cols.item")}</th>
                <th className={th}>{t("intel.reorder.cols.onHand")}</th>
                <th className={th}>{t("intel.reorder.cols.demand")}</th>
                <th className={th}>{t("intel.reorder.cols.incoming")}</th>
                <th className={th}>{t("intel.reorder.cols.useDay")}</th>
                <th className={th}>{t("intel.reorder.cols.cover")}</th>
                <th className={th}>{t("intel.reorder.cols.point")}</th>
                <th className={th}>{t("intel.reorder.cols.suggest")}</th>
                <th className="px-md py-sm" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.itemId} id={r.itemId} className="target:bg-kesarix-orange-tint hover:bg-surface-subtle">
                  <td className="px-md py-sm">
                    <Link href={`/inventory/${r.itemId}`} className="font-medium hover:underline">{r.name}</Link>
                    <span className="block text-label-md text-text-muted">
                      {t("intel.reorder.lead", { days: r.leadTimeDays })}
                      {r.movements90d < 3 && <Badge tone="warning" className="ml-xs">{t("intel.reorder.lowData")}</Badge>}
                    </span>
                  </td>
                  <td className="px-md py-sm text-right tabular-nums">{formatNumber(r.onHand)} {r.unit}</td>
                  <td className="px-md py-sm text-right tabular-nums text-text-muted">{r.openDemand ? formatNumber(r.openDemand) : "—"}</td>
                  <td className="px-md py-sm text-right tabular-nums text-text-muted">{r.incoming ? formatNumber(r.incoming) : "—"}</td>
                  <td className="px-md py-sm text-right tabular-nums">{formatNumber(r.avgDaily)}</td>
                  <td className={`px-md py-sm text-right tabular-nums ${r.daysOfCover !== null && r.daysOfCover < r.leadTimeDays ? "text-danger-text" : ""}`}>{r.daysOfCover ?? "—"}</td>
                  <td className="px-md py-sm text-right tabular-nums">{formatNumber(r.reorderPoint)}</td>
                  <td className="px-md py-sm text-right font-medium tabular-nums">{r.suggestedQty ? `${formatNumber(r.suggestedQty)} ${r.unit}` : "—"}</td>
                  <td className="px-md py-sm">
                    {r.needsReorder && can(session, "purchasing.create") && (
                      <Link href={`/purchasing/orders/new?${new URLSearchParams({ ...(r.lastSupplierId ? { supplier: r.lastSupplierId } : {}), item: r.itemId, qty: String(r.suggestedQty), ...(r.lastRatePaise !== null && r.lastUnit === r.unit ? { rate: String(r.lastRatePaise) } : {}) })}`} className="whitespace-nowrap text-label-md text-info hover:underline">
                        {t("intel.reorder.draftPo")} →
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
