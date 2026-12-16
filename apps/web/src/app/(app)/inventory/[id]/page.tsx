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
import { getItemOperate, listBatchStock, listLocations } from "@/lib/data/operate";
import { daysBetweenIso, formatDate, formatDay, formatNumber, todayIso } from "@/lib/format";
import { getItemDetails } from "@/lib/data/intelligence";
import { ItemDetailsForm } from "../item-details-form";
import { BatchTrackingToggle, MovementForm, TransferForm, UnitEditor } from "../stock-controls";
import { AttachmentsCard } from "@/components/attachments/attachments-card";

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
  const [data, members, operate, godowns, batchStock] = await Promise.all([getItemStock(session, id), listMembers(session), getItemOperate(session, id), listLocations(session), listBatchStock(session, id)]);
  const details = can(session, "inventory.move") || can(session, "quotations.create") ? await getItemDetails(session, id) : null;
  if (!data) notFound();
  const { stock, movements, units } = data;
  const name = new Map(members.map((x) => [x.userId, x.name]));
  const canMove = can(session, "inventory.move");
  const today = todayIso(session.tenant.timezone);
  const choices = batchStock.filter((b) => b.batchId).map((b) => ({ batchId: b.batchId!, batchNo: b.batchNo ?? "", locationId: b.locationId, expiryDate: b.expiryDate, onHand: b.onHand, isExpired: b.isExpired }));
  const showBatches = operate.batchTracked || godowns.length > 1 || operate.atJobWorkers > 0;
  const batches = [...new Map(batchStock.filter((x) => x.batchId).map((x) => [x.batchId!, { id: x.batchId!, no: x.batchNo ?? "—" }])).values()];
  return (
    <>
      <div>
        <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
          {stock.name}
          {stock.isLow && <Badge tone="danger">{t("inventory.low")}</Badge>}
        </h1>
        <p className="font-mono text-mono-sm text-text-muted">{[stock.sku, stock.category].filter(Boolean).join(" · ")}</p>
      </div>
      <section className={`grid grid-cols-1 gap-md ${operate.atJobWorkers > 0 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        <Kpi label={t("inventory.cols.onHand")} value={`${formatNumber(stock.onHand)} ${stock.unit}`} valueClass={stock.isLow ? "text-danger" : ""} />
        <Kpi label={t("inventory.cols.onOrder")} value={`${formatNumber(stock.onOrder)} ${stock.unit}`} />
        {operate.atJobWorkers > 0 && <Kpi label={t("godowns.atJobWorkers")} value={`${formatNumber(operate.atJobWorkers)} ${stock.unit}`} />}
        <Kpi label={t("inventory.cols.min")} value={stock.minStock !== null ? `${formatNumber(stock.minStock)} ${stock.unit}` : "—"} />
      </section>
      {showBatches && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={operate.batchTracked ? t("batches.title") : t("godowns.title")} />
          {batchStock.length === 0 ? <p className="text-body-sm text-text-muted">{t("batches.none")}</p> : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-body-sm">
                <thead className="border-b border-border text-label-md text-text-muted">
                  <tr>
                    <th className="py-xs pr-sm">{t("batches.godown")}</th>
                    {operate.batchTracked && <th className="py-xs pr-sm">{t("batches.batch")}</th>}
                    {operate.batchTracked && <th className="py-xs pr-sm">{t("batches.mfg")}</th>}
                    {operate.batchTracked && <th className="py-xs pr-sm">{t("batches.expiry")}</th>}
                    <th className="py-xs text-right">{t("inventory.cols.onHand")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {batchStock.map((b) => {
                    const soon = !b.isExpired && b.expiryDate !== null && daysBetweenIso(today, b.expiryDate) <= 30;
                    return (
                      <tr key={`${b.locationId}:${b.batchId}`}>
                        <td className="py-xs pr-sm">{b.locationName}</td>
                        {operate.batchTracked && <td className="py-xs pr-sm font-mono text-mono-sm">{b.batchNo ?? "—"}</td>}
                        {operate.batchTracked && <td className="py-xs pr-sm">{b.mfgDate ? formatDay(b.mfgDate) : "—"}</td>}
                        {operate.batchTracked && (
                          <td className="py-xs pr-sm">
                            {b.expiryDate ? formatDay(b.expiryDate) : "—"}
                            {b.isExpired && <Badge tone="danger" className="ml-xs">{t("batches.expired")}</Badge>}
                            {soon && <Badge tone="warning" className="ml-xs">{t("batches.expiresSoon")}</Badge>}
                          </td>
                        )}
                        <td className={`py-xs text-right tabular-nums ${b.onHand < 0 ? "text-danger-text" : ""}`}>{formatNumber(b.onHand)} {stock.unit}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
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
              <MovementForm itemId={stock.itemId} units={units.map((u) => u.unit)} base={stock.unit} godowns={godowns} batchTracked={operate.batchTracked} batches={choices} labels={m.inventory} batchLabels={m.batches} />
            </Card>
          )}
          {canMove && godowns.length > 1 && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("transfer.title")} />
              <TransferForm itemId={stock.itemId} units={units.map((u) => u.unit)} base={stock.unit} godowns={godowns} batchTracked={operate.batchTracked} batches={choices} labels={m.transfer} batchLabels={m.batches} qtyLabels={{ qty: m.inventory.qty, unit: m.inventory.unit }} />
            </Card>
          )}
          {details && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("itemDetails.title")} />
              <ItemDetailsForm itemId={stock.itemId} details={details} labels={m.itemDetails} />
            </Card>
          )}
          {canMove && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("batches.title")} />
              <BatchTrackingToggle itemId={stock.itemId} tracked={operate.batchTracked} locked={operate.hasStock} labels={m.batches} />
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
      {operate.batchTracked && batches.length > 0 && (
        // INV-10: certificates per batch, shared on the order link once the batch is dispatched.
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("admin.batchDocs.title")} />
          <p className="text-body-sm text-text-muted">{t("admin.batchDocs.hint")}</p>
          <ul className="flex flex-col divide-y divide-border">
            {batches.map((b) => (
              <li key={b.id} className="py-sm">
                <AttachmentsCard session={session} type="batch" entityId={b.id} t={t} labels={m.attachments} title={t("admin.batchDocs.batch", { batch: b.no })} bare />
              </li>
            ))}
          </ul>
        </Card>
      )}
      <AttachmentsCard session={session} type="item" entityId={id} t={t} labels={m.attachments} />
    </>
  );
}
