import Link from "next/link";
import { Suspense } from "react";
import { poTone } from "@/components/purchasing/status";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listPurchaseOrders, PO_VIEWS, type PoView } from "@/lib/data/operate";
import { formatDay, formatINR } from "@/lib/format";

export const metadata = { title: "Purchase orders" };

export default function PurchaseOrdersPage(props: PageProps<"/purchasing/orders">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/purchasing/orders">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "purchasing.view")) return <NoAccess message={t("common.noAccess")} />;
  const view = PO_VIEWS.includes(params.f as PoView) ? (params.f as PoView) : "open";
  const rows = await listPurchaseOrders(session, view);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="text-headline-lg">{t("purchasing.tabs.orders")}</h1>
        {can(session, "purchasing.create") && <ButtonLink href="/purchasing/orders/new" variant="primary" icon="add">{t("purchasing.new")}</ButtonLink>}
      </div>
      <nav aria-label={t("purchasing.tabs.orders")} className="flex gap-sm overflow-x-auto">
        {PO_VIEWS.map((v) => (
          <Link key={v} href={`/purchasing/orders?f=${v}`} aria-current={v === view ? "page" : undefined} className="whitespace-nowrap rounded-full border border-border bg-surface px-md py-xs text-label-lg text-text-muted aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-on-navy">
            {t(`purchasing.views.${v}`)}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("purchasing.empty")}</Card>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left text-body-sm">
            <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
              <tr>
                <th className="px-md py-sm">{t("purchasing.cols.number")}</th>
                <th className="px-md py-sm">{t("purchasing.cols.supplier")}</th>
                <th className="px-md py-sm">{t("purchasing.cols.date")}</th>
                <th className="px-md py-sm">{t("purchasing.cols.expected")}</th>
                <th className="px-md py-sm text-right">{t("purchasing.cols.total")}</th>
                <th className="px-md py-sm">{t("purchasing.cols.status")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((p) => (
                <tr key={p.id} className="hover:bg-surface-subtle">
                  <td className="px-md py-sm"><Link href={`/purchasing/orders/${p.id}`} className="font-mono text-mono-sm hover:underline">{p.number}</Link></td>
                  <td className="px-md py-sm">{p.supplierName}</td>
                  <td className="px-md py-sm font-mono text-mono-sm">{formatDay(p.orderDate)}</td>
                  <td className={`px-md py-sm font-mono text-mono-sm ${p.isOverdue ? "text-danger-text" : ""}`}>{p.expectedDate ? formatDay(p.expectedDate) : "—"}</td>
                  <td className="px-md py-sm text-right tabular-nums">{formatINR(p.total)}</td>
                  <td className="px-md py-sm">
                    <Badge tone={poTone(p.status)}>{t(`purchasing.status.${p.status}`)}</Badge>
                    {p.isOverdue && <Badge tone="danger" className="ml-xs">{t("purchasing.overdue")}</Badge>}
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
