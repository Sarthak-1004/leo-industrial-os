import Link from "next/link";
import { Suspense } from "react";
import { quoteTone } from "@/components/sales/status";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listQuotations, type QuotationView } from "@/lib/data/sales";
import { formatDay, formatINR } from "@/lib/format";

export const metadata = { title: "Quotations" };
const VIEWS: QuotationView[] = ["all", "draft", "sent", "accepted", "expired"];

export default function QuotationsPage(props: PageProps<"/sales/quotations">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/sales/quotations">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "quotations.view")) return <NoAccess message={t("common.noAccess")} />;
  const view = VIEWS.includes(params.f as QuotationView) ? (params.f as QuotationView) : "all";
  const rows = await listQuotations(session, view);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="text-headline-lg">{t("sales.tabs.quotations")}</h1>
        {can(session, "quotations.create") && <ButtonLink href="/sales/quotations/new" variant="primary" icon="add">{t("sales.quotations.new")}</ButtonLink>}
      </div>
      <nav aria-label={t("sales.tabs.quotations")} className="flex gap-sm overflow-x-auto">
        {VIEWS.map((v) => (
          <Link key={v} href={`/sales/quotations?f=${v}`} aria-current={v === view ? "page" : undefined} className="whitespace-nowrap rounded-full border border-border bg-surface px-md py-xs text-label-lg text-text-muted aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-on-navy">
            {t(`sales.quotations.views.${v}`)}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("sales.quotations.empty")}</Card>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left text-body-sm">
            <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
              <tr>
                <th className="px-md py-sm">{t("sales.quotations.colNumber")}</th>
                <th className="px-md py-sm">{t("sales.quotations.colCustomer")}</th>
                <th className="px-md py-sm">{t("sales.quotations.colDate")}</th>
                <th className="px-md py-sm">{t("sales.quotations.colValidUntil")}</th>
                <th className="px-md py-sm text-right">{t("sales.quotations.colTotal")}</th>
                <th className="px-md py-sm">{t("sales.quotations.colStatus")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((q) => (
                <tr key={q.id} className="hover:bg-surface-subtle">
                  <td className="px-md py-sm"><Link href={`/sales/quotations/${q.id}`} className="font-mono text-mono-sm hover:underline">{q.number}</Link> <span className="text-label-md text-text-muted">v{q.version}</span></td>
                  <td className="px-md py-sm">{q.customerName}</td>
                  <td className="px-md py-sm font-mono text-mono-sm">{formatDay(q.quoteDate)}</td>
                  <td className="px-md py-sm font-mono text-mono-sm">{formatDay(q.validUntil)}</td>
                  <td className="px-md py-sm text-right tabular-nums">{formatINR(q.total)}</td>
                  <td className="px-md py-sm"><Badge tone={quoteTone(q.status)}>{t(`sales.quoteStatus.${q.status}`)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
