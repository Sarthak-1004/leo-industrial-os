import Link from "next/link";
import { Suspense } from "react";
import { orderTone } from "@/components/sales/status";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listOrders, type OrderView } from "@/lib/data/sales";
import { formatDay, formatINR } from "@/lib/format";

export const metadata = { title: "Orders" };
const VIEWS: OrderView[] = ["open", "delayed", "draft", "closed"];

export default function OrdersPage(props: PageProps<"/sales/orders">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/sales/orders">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "orders.view")) return <NoAccess message={t("common.noAccess")} />;
  const view = VIEWS.includes(params.f as OrderView) ? (params.f as OrderView) : "open";
  const rows = await listOrders(session, view);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="text-headline-lg">{t("sales.tabs.orders")}</h1>
        {can(session, "orders.create") && <ButtonLink href="/sales/orders/new" variant="primary" icon="add">{t("sales.orders.new")}</ButtonLink>}
      </div>
      <nav aria-label={t("sales.tabs.orders")} className="flex gap-sm overflow-x-auto">
        {VIEWS.map((v) => (
          <Link key={v} href={`/sales/orders?f=${v}`} aria-current={v === view ? "page" : undefined} className="whitespace-nowrap rounded-full border border-border bg-surface px-md py-xs text-label-lg text-text-muted aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-on-navy">
            {t(`sales.orders.views.${v}`)}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("sales.orders.empty")}</Card>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left text-body-sm">
            <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
              <tr>
                <th className="px-md py-sm">{t("sales.orders.colNumber")}</th>
                <th className="px-md py-sm">{t("sales.orders.colCustomer")}</th>
                <th className="px-md py-sm">{t("sales.orders.colDate")}</th>
                <th className="px-md py-sm">{t("sales.orders.colRequested")}</th>
                <th className="px-md py-sm text-right">{t("sales.orders.colTotal")}</th>
                <th className="px-md py-sm">{t("sales.orders.colStatus")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((o) => (
                <tr key={o.id} className="hover:bg-surface-subtle">
                  <td className="px-md py-sm"><Link href={`/sales/orders/${o.id}`} className="font-mono text-mono-sm hover:underline">{o.number}</Link></td>
                  <td className="px-md py-sm">{o.customerName}</td>
                  <td className="px-md py-sm font-mono text-mono-sm">{formatDay(o.orderDate)}</td>
                  <td className={`px-md py-sm font-mono text-mono-sm ${o.isDelayed ? "text-danger-text" : ""}`}>{o.requestedDate ? formatDay(o.requestedDate) : "—"}</td>
                  <td className="px-md py-sm text-right tabular-nums">{formatINR(o.total)}</td>
                  <td className="px-md py-sm">
                    <Badge tone={orderTone(o.status)}>{t(`sales.orderStatus.${o.status}`)}</Badge>
                    {o.isDelayed && <Badge tone="danger" className="ml-xs">{t("sales.orders.delayed")}</Badge>}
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
