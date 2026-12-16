import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listStock } from "@/lib/data/inventory";
import { formatDate, formatNumber } from "@/lib/format";

export const metadata = { title: "Stock" };

export default function InventoryPage(props: PageProps<"/inventory">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/inventory">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const all = await listStock(session);
  const view = params.f === "low" ? "low" : "all";
  const q = typeof params.q === "string" ? params.q.toLowerCase() : "";
  const rows = all.filter((r) => (view === "low" ? r.isLow : true) && (!q || [r.name, r.sku, r.category].some((v) => v?.toLowerCase().includes(q))));
  const th = "px-md py-sm text-label-md text-text-muted";
  const showJw = all.some((r) => r.atJobWorkers > 0);
  // ORD-11: shown once any stock is held for orders.
  const showReserved = all.some((r) => (r.reserved ?? 0) > 0);
  return (
    <>
      <div className="flex flex-col gap-md lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-headline-lg">{t("inventory.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("inventory.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-sm">
        <Link href="/inventory/scan" className="inline-flex items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg hover:bg-surface-subtle">
          <Icon name="barcode_scanner" className="text-[18px]" />
          {t("scan.title")}
        </Link>
        <Link href="/inventory/godowns" className="inline-flex items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg hover:bg-surface-subtle">
          <Icon name="warehouse" className="text-[18px]" />
          {t("godowns.title")}
        </Link>
        {can(session, "reports.export") && (
          <Link href="/inventory/export" prefetch={false} className="inline-flex items-center gap-xs rounded-md border border-border bg-surface px-md py-sm text-label-lg hover:bg-surface-subtle">
            <Icon name="download" className="text-[18px]" />
            {t("inventory.export")}
          </Link>
        )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-sm">
        {(["all", "low"] as const).map((v) => (
          <Link key={v} href={v === "all" ? "/inventory" : "/inventory?f=low"} aria-current={v === view ? "page" : undefined} className="rounded-full border border-border bg-surface px-md py-xs text-label-lg text-text-muted aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-on-navy">
            {t(`inventory.views.${v}`)} ({v === "low" ? all.filter((r) => r.isLow).length : all.length})
          </Link>
        ))}
        <form role="search" className="ml-auto">
          <input type="search" name="q" defaultValue={q} aria-label={t("customers.search")} placeholder={t("customers.search")} className="rounded-md border border-border-strong bg-surface px-sm py-xs text-body-sm" />
        </form>
      </div>
      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("inventory.empty")}</Card>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left text-body-sm">
            <thead className="border-b border-border bg-surface-subtle">
              <tr>
                <th className={th}>{t("inventory.cols.item")}</th>
                <th className={th}>{t("inventory.cols.category")}</th>
                <th className={`${th} text-right`}>{t("inventory.cols.onHand")}</th>
                {showReserved && <th className={`${th} text-right`}>{t("admin.stock.reserved")}</th>}
                {showReserved && <th className={`${th} text-right`}>{t("admin.stock.available")}</th>}
                {showJw && <th className={`${th} text-right`}>{t("godowns.atJobWorkers")}</th>}
                <th className={`${th} text-right`}>{t("inventory.cols.onOrder")}</th>
                <th className={`${th} text-right`}>{t("inventory.cols.min")}</th>
                <th className={th}>{t("inventory.cols.last")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.itemId} className="hover:bg-surface-subtle">
                  <td className="px-md py-sm">
                    <Link href={`/inventory/${r.itemId}`} className="font-medium hover:underline">{r.name}</Link>
                    {r.sku && <span className="block font-mono text-mono-sm text-text-muted">{r.sku}</span>}
                  </td>
                  <td className="px-md py-sm text-text-muted">{r.category ?? "—"}</td>
                  <td className={`px-md py-sm text-right tabular-nums ${r.onHand < 0 ? "text-danger-text" : ""}`}>
                    {formatNumber(r.onHand)} {r.unit} {r.isLow && <Badge tone="danger" className="ml-xs">{t("inventory.low")}</Badge>}
                  </td>
                  {showReserved && <td className="px-md py-sm text-right tabular-nums text-text-muted">{r.reserved ? `${formatNumber(r.reserved)} ${r.unit}` : "—"}</td>}
                  {showReserved && <td className={`px-md py-sm text-right tabular-nums ${(r.available ?? 0) < 0 ? "text-danger-text" : ""}`}>{formatNumber(r.available ?? r.onHand)} {r.unit}</td>}
                  {showJw && <td className="px-md py-sm text-right tabular-nums text-text-muted">{r.atJobWorkers ? `${formatNumber(r.atJobWorkers)} ${r.unit}` : "—"}</td>}
                  <td className="px-md py-sm text-right tabular-nums text-text-muted">{r.onOrder ? `${formatNumber(r.onOrder)} ${r.unit}` : "—"}</td>
                  <td className="px-md py-sm text-right tabular-nums text-text-muted">{r.minStock !== null ? formatNumber(r.minStock) : "—"}</td>
                  <td className="px-md py-sm text-text-muted">{r.lastMovementAt ? formatDate(new Date(r.lastMovementAt), session.tenant.timezone) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
