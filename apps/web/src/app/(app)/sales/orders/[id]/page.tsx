import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { lineFromDoc } from "@/lib/sales/lines";
import { orderTone } from "@/components/sales/status";
import { TotalsBlock } from "@/components/sales/totals";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { listDispatches } from "@/lib/data/inventory";
import { getWritebackFor } from "@/lib/data/intelligence";
import { listLocations } from "@/lib/data/operate";
import { getTallyStatus } from "@/lib/data/tally";
import { SendToTally } from "../../../settings/tally/writeback/writeback-controls";
import { getOrder, listCustomerOptions, listItems, type OrderStatus } from "@/lib/data/sales";
import { formatDate, formatDay, formatINR, formatNumber, todayIso } from "@/lib/format";
import { totalsLabels } from "../../quotations/totals-labels";
import { OrderForm } from "../order-form";
import { DispatchForm, ReverseDispatch, ShareOrderLink } from "./dispatch-controls";
import { OrderControls } from "./order-controls";
import { AttachmentsCard } from "@/components/attachments/attachments-card";
import { ApprovalBanner } from "@/components/approvals/approval-banner";
import { ActionForm } from "@/components/ui/action-form";
import { latestApproval } from "@/lib/data/admin";
import { reserveOrderStock } from "@/lib/operate/admin-actions";

export const metadata = { title: "Order" };
const STEPS: OrderStatus[] = ["confirmed", "in_progress", "partially_dispatched", "dispatched", "completed"];

export default function OrderPage(props: PageProps<"/sales/orders/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/sales/orders/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "orders.view")) return <NoAccess message={t("common.noAccess")} />;
  const [o, members, dispatches, godowns] = await Promise.all([getOrder(session, id), listMembers(session), listDispatches(session, id), listLocations(session)]);
  if (!o) notFound();
  const name = new Map(members.map((x) => [x.userId, x.name]));
  // TALLY-10: a confirmed order can be queued for posting into Tally as a sales order.
  const canTally = can(session, "orders.edit") && !["draft", "cancelled"].includes(o.status);
  const tally = canTally ? await getTallyStatus(session) : null;
  const tallyState = tally?.enabled ? await getWritebackFor(session, "sales_order", o.id) : null;
  const stepIndex = STEPS.indexOf(o.status);
  const editable = o.status === "draft" && can(session, "orders.create");
  const [customers, items] = editable ? await Promise.all([listCustomerOptions(session), listItems(session)]) : [[], []];
  const approval = o.status === "draft" ? await latestApproval(session, "order_credit", o.id) : null;
  // ORD-11: stock can be held for an order from confirmation until it is dispatched.
  const canReserve = can(session, "orders.edit") && !session.demo && ["confirmed", "in_progress", "partially_dispatched", "on_hold"].includes(o.status);
  const anyReserved = o.lines.some((l) => (l.reservedQty ?? 0) > 0);

  return (
    <>
      <div className="flex flex-col gap-xs">
        <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
          <span className="font-mono">{o.number}</span>
          <Badge tone={orderTone(o.status)}>{t(`sales.orderStatus.${o.status}`)}</Badge>
          {o.isDelayed && <Badge tone="danger">{t("sales.orders.delayed")}</Badge>}
        </h1>
        <p className="text-body-sm text-text-muted">
          <Link href={`/customers/${o.customerId}`} className="hover:underline">{o.customerName}</Link>
          {o.customerPoRef && ` · ${o.customerPoRef}`}
          {o.quotation && <> · <Link href={`/sales/quotations/${o.quotation.id}`} className="hover:underline">{t("sales.orders.fromQuotation", { number: o.quotation.number })}</Link></>}
        </p>
      </div>

      <ApprovalBanner approval={approval} t={t} canWithdraw={approval?.requestedBy === session.user.id} path={`/sales/orders/${o.id}`} />

      {o.status !== "draft" && o.status !== "cancelled" && o.status !== "on_hold" && (
        <ol className="grid grid-cols-2 gap-sm sm:grid-cols-5">
          {STEPS.map((s, i) => (
            <li key={s} className={`flex items-center gap-sm rounded-md border px-sm py-xs text-label-md ${i <= stepIndex ? "border-success bg-success-tint text-success-text" : "border-border text-text-muted"}`}>
              <span className="flex h-6 w-6 items-center justify-center rounded-full border border-current">{i <= stepIndex ? "✓" : i + 1}</span>
              {t(`sales.orderStatus.${s}`)}
            </li>
          ))}
        </ol>
      )}

      {editable ? (
        <OrderForm
          orderId={o.id}
          fromQuotation={Boolean(o.quotation)}
          customers={customers}
          items={items}
          initial={{ customerId: o.customerId, orderDate: o.orderDate, requestedDate: o.requestedDate ?? "", poRef: o.customerPoRef ?? "", deliveryAddress: o.deliveryAddress ?? "", notes: o.notes ?? "", lines: o.lines.map(lineFromDoc) }}
          labels={m.sales.orders}
          quoteLabels={{ creditWarning: m.sales.quotations.creditWarning, overLimit: m.sales.quotations.overLimit, customer: m.sales.quotations.customer }}
          lineLabels={m.sales.lines}
          totalsLabels={totalsLabels(m)}
        />
      ) : null}

      <div className="grid gap-md lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-md">
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("sales.orders.lines")} />
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-body-sm">
                <thead className="border-b border-border text-label-md text-text-muted">
                  <tr>
                    <th className="py-xs pr-sm">{t("sales.lines.item")}</th>
                    <th className="py-xs pr-sm text-right">{t("sales.orders.ordered")}</th>
                    <th className="py-xs pr-sm text-right">{t("sales.orders.dispatched")}</th>
                    <th className="py-xs pr-sm text-right">{t("sales.orders.pending")}</th>
                    {anyReserved && <th className="py-xs pr-sm text-right">{t("admin.reserve.reserved")}</th>}
                    <th className="py-xs pr-sm text-right">{t("sales.lines.rate")}</th>
                    <th className="py-xs text-right">{t("sales.lines.amount")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {o.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-xs pr-sm">{l.description}{l.hsn && <span className="block text-label-sm text-text-muted">HSN {l.hsn}</span>}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.qty)} {l.unit}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.dispatchedQty ?? 0)} {l.unit}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.qty - (l.dispatchedQty ?? 0))} {l.unit}</td>
                      {anyReserved && <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(Math.min(l.reservedQty ?? 0, Math.max(l.qty - (l.dispatchedQty ?? 0), 0)))} {l.unit}</td>}
                      <td className="py-xs pr-sm text-right tabular-nums">{formatINR(l.ratePaise)}</td>
                      <td className="py-xs text-right tabular-nums">{formatINR(l.taxablePaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ml-auto w-full max-w-sm"><TotalsBlock totals={o.totals} labels={{ ...totalsLabels(m), gst: t("documents.gst") }} taxDisplay={session.tenant.tax_display} /></div>
          </Card>
          <Card className="grid gap-md text-body-sm sm:grid-cols-2">
            <div><p className="text-label-md text-text-muted">{t("sales.orders.orderDate")}</p><p>{formatDay(o.orderDate)}</p></div>
            <div><p className="text-label-md text-text-muted">{t("sales.orders.requestedDate")}</p><p className={o.isDelayed ? "text-danger-text" : ""}>{o.requestedDate ? formatDay(o.requestedDate) : "—"}</p></div>
            <div className="sm:col-span-2"><p className="text-label-md text-text-muted">{t("sales.orders.deliveryAddress")}</p><p className="whitespace-pre-line">{o.deliveryAddress ?? "—"}</p></div>
            {o.notes && <div className="sm:col-span-2"><p className="text-label-md text-text-muted">{t("sales.orders.notes")}</p><p className="whitespace-pre-line">{o.notes}</p></div>}
          </Card>
        </div>
        <div className="flex flex-col gap-md">
          {can(session, "orders.edit") && ["confirmed", "in_progress", "partially_dispatched"].includes(o.status) && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("dispatch.title")} />
              <DispatchForm
                orderId={o.id}
                lines={o.lines.map((l) => ({ id: l.id, description: l.description, qty: l.qty, dispatched: l.dispatchedQty ?? 0, unit: l.unit }))}
                today={todayIso(session.tenant.timezone)}
                canOverride={can(session, "orders.create")}
                godowns={godowns}
                godownLabel={m.batches.godown}
                labels={m.dispatch}
              />
            </Card>
          )}
          {canReserve && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("admin.reserve.title")} />
              <p className="text-body-sm text-text-muted">{t("admin.reserve.hint")}</p>
              <div className="flex flex-wrap gap-sm">
                <ActionForm action={reserveOrderStock} hidden={{ orderId: o.id, intent: "reserve" }} submit={t("admin.reserve.reserve")} icon="inventory" variant="secondary" />
                {anyReserved && <ActionForm action={reserveOrderStock} hidden={{ orderId: o.id, intent: "release" }} submit={t("admin.reserve.release")} variant="ghost" />}
              </div>
            </Card>
          )}
          {tally?.enabled && (
            <Card className="flex items-center justify-between gap-sm">
              <span className="text-label-lg">{t("writeback.title")}</span>
              {tallyState ? <Badge tone="info">{t(`writeback.status.${tallyState}`)}</Badge> : <SendToTally kind="sales_order" sourceId={o.id} back={`/sales/orders/${o.id}`} labels={m.writeback} />}
            </Card>
          )}
          {o.status !== "draft" && (
            <ShareOrderLink orderId={o.id} labels={m.dispatch} copy={{ copy: t("reminders.copyLink"), copied: t("reminders.copied"), whatsapp: t("customer360.whatsapp") }} />
          )}
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("dispatch.list")} />
            {dispatches.length === 0 ? <p className="text-body-sm text-text-muted">{t("dispatch.none")}</p> : (
              <ul className="flex flex-col gap-sm">
                {dispatches.map((d) => (
                  <li key={d.id} className={`rounded-md border border-border p-sm text-body-sm ${d.reversed ? "opacity-60" : ""}`}>
                    <p className="flex items-center justify-between gap-sm font-medium">
                      <span className="font-mono">{d.number}</span>
                      <span className="text-label-md text-text-muted">{formatDay(d.date)}</span>
                    </p>
                    {d.reversed && <Badge tone="neutral">{t("dispatch.reversed")}</Badge>}
                    <dl className="mt-xs grid grid-cols-2 gap-x-sm text-label-md">
                      {d.transporter && <><dt className="text-text-muted">{t("dispatch.transporter")}</dt><dd>{d.transporter}</dd></>}
                      {d.lrNumber && <><dt className="text-text-muted">{t("dispatch.lr")}</dt><dd className="font-mono">{d.lrNumber}</dd></>}
                      {d.vehicleNo && <><dt className="text-text-muted">{t("dispatch.vehicle")}</dt><dd className="font-mono">{d.vehicleNo}</dd></>}
                      {d.ewayBillNo && <><dt className="text-text-muted">{t("dispatch.eway")}</dt><dd className="font-mono">{d.ewayBillNo}</dd></>}
                    </dl>
                    {/* ORD-06: dispatch photos (loaded vehicle, seals, LR copy), taken on the phone. */}
                    <div className="mt-sm">
                      <AttachmentsCard
                        session={session}
                        type="dispatch"
                        entityId={d.id}
                        t={t}
                        labels={m.attachments}
                        title={t("dispatch.photos")}
                        hint={t("dispatch.photosHint")}
                        bare
                        camera
                      />
                    </div>
                    {!d.reversed && can(session, "orders.create") && <ReverseDispatch orderId={o.id} dispatchId={d.id} labels={m.dispatch} />}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {can(session, o.status === "draft" ? "orders.create" : "orders.edit") && (
            <OrderControls orderId={o.id} status={o.status} customerName={o.customerName} labels={{ ...m.sales.orders, holdInfo: t("admin.approvals.holdInfo"), requestApproval: t("admin.approvals.requestApproval") }} statusLabels={m.sales.orderStatus} />
          )}
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("sales.orders.timeline")} />
            <ol>
              {o.events.map((e) => (
                <li key={e.id} className="border-b border-border py-sm text-body-sm last:border-0">
                  <p className="font-medium">{e.fromStatus ? `${t(`sales.orderStatus.${e.fromStatus as "draft"}`)} → ` : ""}{t(`sales.orderStatus.${e.toStatus as "draft"}`)}</p>
                  {e.note && <p className="text-text-muted">{e.note}</p>}
                  <p className="text-label-md text-text-muted">{formatDate(new Date(e.occurredAt), session.tenant.timezone)}{e.actorId && name.get(e.actorId) ? ` · ${name.get(e.actorId)}` : ""}</p>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
      <AttachmentsCard session={session} type="sales_order" entityId={id} t={t} labels={m.attachments} />
    </>
  );
}
