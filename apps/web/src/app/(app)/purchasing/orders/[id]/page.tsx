import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { poTone } from "@/components/purchasing/status";
import { TotalsBlock } from "@/components/sales/totals";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { getPurchaseOrder, listLocations, listSuppliers } from "@/lib/data/operate";
import { listItems } from "@/lib/data/sales";
import { formatDate, formatDay, formatINR, formatNumber, todayIso } from "@/lib/format";
import { lineFromDoc } from "@/lib/sales/lines";
import { totalsLabels } from "../../../sales/quotations/totals-labels";
import { PoForm } from "../po-form";
import { supplierOptions } from "../supplier-options";
import { GrnForm, PoStatusControls, SharePoLink } from "./po-controls";
import { AttachmentsCard } from "@/components/attachments/attachments-card";

export const metadata = { title: "Purchase order" };

export default function PurchaseOrderPage(props: PageProps<"/purchasing/orders/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/purchasing/orders/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "purchasing.view") && !can(session, "inventory.move")) return <NoAccess message={t("common.noAccess")} />;
  const [po, members, godowns] = await Promise.all([getPurchaseOrder(session, id), listMembers(session), listLocations(session)]);
  if (!po) notFound();
  const name = new Map(members.map((x) => [x.userId, x.name]));
  const editable = po.status === "draft" && can(session, "purchasing.create");
  const [suppliers, items] = editable ? await Promise.all([listSuppliers(session), listItems(session)]) : [[], []];
  const receivable = ["approved", "sent", "partially_received"].includes(po.status) && (can(session, "inventory.move") || can(session, "purchasing.create"));
  const lineName = new Map(po.lines.map((l) => [l.id, l.description]));

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
            <span className="font-mono">{po.number}</span>
            <Badge tone={poTone(po.status)}>{t(`purchasing.status.${po.status}`)}</Badge>
            {po.isOverdue && <Badge tone="danger">{t("purchasing.overdue")}</Badge>}
          </h1>
          <p className="text-body-sm text-text-muted">
            <Link href={`/purchasing/suppliers/${po.supplierId}`} className="hover:underline">{po.supplierName}</Link>
            {` · ${formatDay(po.orderDate)}`}
            {po.expectedDate && ` → ${formatDay(po.expectedDate)}`}
          </p>
        </div>
        {po.status !== "draft" && <ButtonLink href={`/purchasing/orders/${po.id}/print`} icon="print">{t("purchasing.print")}</ButtonLink>}
      </div>

      {editable && (
        <PoForm
          poId={po.id}
          suppliers={supplierOptions(session, suppliers)}
          items={items}
          initial={{ supplierId: po.supplierId, orderDate: po.orderDate, expectedDate: po.expectedDate ?? "", terms: po.terms ?? "", notes: po.notes ?? "", lines: po.lines.map(lineFromDoc) }}
          labels={m.purchasing}
          lineLabels={m.sales.lines}
          totalsLabels={totalsLabels(m)}
        />
      )}

      <div className="grid gap-md lg:grid-cols-[1fr_360px]">
        <div className="flex flex-col gap-md">
          <Card className="flex flex-col gap-sm">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-body-sm">
                <thead className="border-b border-border text-label-md text-text-muted">
                  <tr>
                    <th className="py-xs pr-sm">{t("sales.lines.item")}</th>
                    <th className="py-xs pr-sm text-right">{t("purchasing.ordered")}</th>
                    <th className="py-xs pr-sm text-right">{t("purchasing.received")}</th>
                    <th className="py-xs pr-sm text-right">{t("sales.lines.rate")}</th>
                    <th className="py-xs text-right">{t("sales.lines.amount")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {po.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-xs pr-sm">{l.description}{l.hsn && <span className="block text-label-sm text-text-muted">HSN {l.hsn}</span>}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.qty)} {l.unit}</td>
                      <td className={`py-xs pr-sm text-right tabular-nums ${l.receivedQty >= l.qty ? "text-success-text" : ""}`}>{formatNumber(l.receivedQty)} {l.unit}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatINR(l.ratePaise)}</td>
                      <td className="py-xs text-right tabular-nums">{formatINR(l.taxablePaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ml-auto w-full max-w-sm"><TotalsBlock totals={po.totals} labels={{ ...totalsLabels(m), gst: t("documents.gst") }} taxDisplay={session.tenant.tax_display} /></div>
          </Card>
          {(po.terms || po.notes) && (
            <Card className="grid gap-md text-body-sm sm:grid-cols-2">
              {po.terms && <div><p className="text-label-md text-text-muted">{t("purchasing.terms")}</p><p className="whitespace-pre-line">{po.terms}</p></div>}
              {po.notes && <div><p className="text-label-md text-text-muted">{t("purchasing.notes")}</p><p className="whitespace-pre-line">{po.notes}</p></div>}
            </Card>
          )}
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("purchasing.receipts")} />
            {po.receipts.length === 0 ? <p className="text-body-sm text-text-muted">{t("purchasing.noReceipts")}</p> : (
              <ul className="flex flex-col gap-sm">
                {po.receipts.map((g) => (
                  <li key={g.id} className="rounded-md border border-border p-sm text-body-sm">
                    <p className="flex flex-wrap items-center justify-between gap-sm font-medium">
                      <span className="font-mono">{g.number}</span>
                      <span className="text-label-md text-text-muted">{formatDay(g.receivedOn)} · {g.locationName}</span>
                    </p>
                    {g.invoiceRef && <p className="text-label-md text-text-muted">{t("purchasing.invoiceRef")}: {g.invoiceRef}</p>}
                    <ul className="mt-xs text-label-md">
                      {g.lines.map((x, i) => (
                        <li key={i}>{lineName.get(x.poLineId) ?? "—"}: {formatNumber(x.qty)}{x.batchNo && <span className="font-mono"> · {t("batches.batch")} {x.batchNo}</span>}</li>
                      ))}
                    </ul>
                    {g.overrideReason && <p className="mt-xs text-label-md text-warning-text">{g.overrideReason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-md">
          {receivable && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("purchasing.grn")} />
              <GrnForm
                poId={po.id}
                lines={po.lines.map((l) => ({ id: l.id, description: l.description, qty: l.qty, received: l.receivedQty, unit: l.unit, batchTracked: l.batchTracked }))}
                godowns={godowns}
                today={todayIso(session.tenant.timezone)}
                canOverride={can(session, "purchasing.approve")}
                labels={m.purchasing}
              />
            </Card>
          )}
          {can(session, "purchasing.create") && ["approved", "sent", "partially_received", "received"].includes(po.status) && (
            <SharePoLink poId={po.id} labels={m.purchasing} copy={{ copy: t("reminders.copyLink"), copied: t("reminders.copied"), whatsapp: t("customer360.whatsapp") }} />
          )}
          {can(session, "purchasing.create") && (
            <PoStatusControls poId={po.id} status={po.status} canApprove={can(session, "purchasing.approve")} labels={m.purchasing} />
          )}
          {po.events.length > 0 && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("purchasing.history")} />
              <ol>
                {po.events.map((e) => (
                  <li key={e.id} className="border-b border-border py-sm text-body-sm last:border-0">
                    <p className="font-medium">{e.fromStatus ? `${t(`purchasing.status.${e.fromStatus as "draft"}`)} → ` : ""}{t(`purchasing.status.${e.toStatus as "draft"}`)}</p>
                    {e.note && <p className="text-text-muted">{e.note}</p>}
                    <p className="text-label-md text-text-muted">{formatDate(new Date(e.occurredAt), session.tenant.timezone)}{e.actorId && name.get(e.actorId) ? ` · ${name.get(e.actorId)}` : ""}</p>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>
      </div>
      <AttachmentsCard session={session} type="purchase_order" entityId={id} t={t} labels={m.attachments} />
    </>
  );
}
