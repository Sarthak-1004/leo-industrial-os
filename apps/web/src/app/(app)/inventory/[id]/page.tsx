import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Kpi } from "@/components/ui/kpi";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { getItemStock } from "@/lib/data/inventory";
import { formatDate, formatNumber } from "@/lib/format";
import { MovementForm, UnitEditor } from "../stock-controls";

export const metadata = { title: "Item stock" };

export default function ItemStockPage(props: PageProps<"/inventory/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/inventory/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const [data, members] = await Promise.all([getItemStock(session, id), listMembers(session)]);
  if (!data) notFound();
  const { stock, movements, units } = data;
  const name = new Map(members.map((x) => [x.userId, x.name]));
  const canMove = can(session, "inventory.move");
  return (
    <>
      <div>
        <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
          {stock.name}
          {stock.isLow && <Badge tone="danger">{t("inventory.low")}</Badge>}
        </h1>
        <p className="font-mono text-mono-sm text-text-muted">{[stock.sku, stock.category].filter(Boolean).join(" · ")}</p>
      </div>
      <section className="grid grid-cols-1 gap-md sm:grid-cols-3">
        <Kpi label={t("inventory.cols.onHand")} value={`${formatNumber(stock.onHand)} ${stock.unit}`} valueClass={stock.isLow ? "text-danger" : ""} />
        <Kpi label={t("inventory.cols.onOrder")} value={`${formatNumber(stock.onOrder)} ${stock.unit}`} />
        <Kpi label={t("inventory.cols.min")} value={stock.minStock !== null ? `${formatNumber(stock.minStock)} ${stock.unit}` : "—"} />
      </section>
      <div className="grid gap-md lg:grid-cols-[1fr_360px]">
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("inventory.history")} />
          {movements.length === 0 ? (
            <p className="text-body-sm text-text-muted">{t("inventory.noHistory")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-body-sm">
                <thead className="border-b border-border text-label-md text-text-muted">
                  <tr>
                    <th className="py-xs pr-sm">{t("inventory.cols.last")}</th>
                    <th className="py-xs pr-sm">{t("inventory.type")}</th>
                    <th className="py-xs pr-sm text-right">{t("inventory.qty")}</th>
                    <th className="py-xs pr-sm text-right">{t("inventory.balanceAfter")}</th>
                    <th className="py-xs">{t("inventory.reason")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {movements.map((mv) => (
                    <tr key={mv.id} className="align-top">
                      <td className="py-xs pr-sm text-text-muted">{formatDate(new Date(mv.occurredAt), session.tenant.timezone)}</td>
                      <td className="py-xs pr-sm">{t(`inventory.types.${mv.type as "receipt"}`)}</td>
                      <td className={`py-xs pr-sm text-right tabular-nums ${mv.qtyBase < 0 ? "text-danger-text" : "text-success-text"}`}>
                        {mv.qtyBase > 0 ? "+" : ""}{formatNumber(mv.qtyBase)} {stock.unit}
                        {mv.unitEntered.toLowerCase() !== stock.unit.toLowerCase() && <span className="block text-label-sm text-text-muted">{formatNumber(mv.qtyEntered)} {mv.unitEntered}</span>}
                      </td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(mv.balanceAfter)}</td>
                      <td className="py-xs text-text-muted">
                        {mv.referenceType === "dispatch" ? mv.reason : mv.reason ?? "—"}
                        {mv.actorId && name.get(mv.actorId) && <span className="block text-label-sm">{t("inventory.by", { name: name.get(mv.actorId)! })}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <div className="flex flex-col gap-md">
          {canMove && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("inventory.newMovement")} />
              <MovementForm itemId={stock.itemId} units={units.map((u) => u.unit)} base={stock.unit} labels={m.inventory} />
            </Card>
          )}
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("inventory.units")} />
            {canMove ? <UnitEditor itemId={stock.itemId} base={stock.unit} units={units} labels={m.inventory} /> : (
              <ul className="text-body-sm">{units.map((u) => <li key={u.unit}>{t("inventory.unitRow", { unit: u.unit, factor: u.factor, base: stock.unit })}</li>)}</ul>
            )}
            <Link href="/sales/items" className="text-label-md text-info hover:underline">{t("sales.tabs.items")} →</Link>
          </Card>
        </div>
      </div>
    </>
  );
}
