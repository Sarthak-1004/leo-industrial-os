import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { poTone } from "@/components/purchasing/status";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getSupplier, listPurchaseOrders } from "@/lib/data/operate";
import { formatDay, formatINR } from "@/lib/format";
import { SupplierForm } from "../supplier-form";
import { AttachmentsCard } from "@/components/attachments/attachments-card";

export const metadata = { title: "Supplier" };

export default function SupplierPage(props: PageProps<"/purchasing/suppliers/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/purchasing/suppliers/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "purchasing.view") && !can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const supplier = await getSupplier(session, id);
  if (!supplier) notFound();
  const pos = can(session, "purchasing.view") ? (await Promise.all((["open", "draft", "closed"] as const).map((v) => listPurchaseOrders(session, v, supplier.id)))).flat() : [];
  const canEdit = can(session, "purchasing.create") || can(session, "inventory.move");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
          {supplier.name}
          {supplier.isJobWorker && <Badge tone="brand">{t("suppliers.jobWorkerBadge")}</Badge>}
          {supplier.archived && <Badge tone="neutral">{t("suppliers.archive")}</Badge>}
        </h1>
        <div className="flex gap-sm">
          {can(session, "purchasing.create") && <ButtonLink href={`/purchasing/orders/new?supplier=${supplier.id}`} icon="add">{t("purchasing.new")}</ButtonLink>}
          {supplier.isJobWorker && can(session, "inventory.move") && <ButtonLink href={`/job-work/new?supplier=${supplier.id}`} icon="precision_manufacturing">{t("jobWork.new")}</ButtonLink>}
        </div>
      </div>
      {canEdit ? <SupplierForm supplier={supplier} labels={m.suppliers} optional={t("common.optional")} gstLabels={{ fetch: t("admin.gst.fetch"), fetched: t("admin.gst.fetched") }} /> : null}
      {pos.length > 0 && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("purchasing.tabs.orders")} />
          <ul className="divide-y divide-border">
            {pos.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-sm py-sm text-body-sm">
                <Link href={`/purchasing/orders/${p.id}`} className="font-mono text-mono-sm hover:underline">{p.number}</Link>
                <span className="text-text-muted">{formatDay(p.orderDate)}</span>
                <span className="tabular-nums">{formatINR(p.total)}</span>
                <Badge tone={poTone(p.status)}>{t(`purchasing.status.${p.status}`)}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <AttachmentsCard session={session} type="supplier" entityId={id} t={t} labels={m.attachments} />
    </>
  );
}
