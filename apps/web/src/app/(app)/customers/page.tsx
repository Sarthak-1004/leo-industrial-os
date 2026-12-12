import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import Link from "next/link";
import { Badge, overdueTone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { inputClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listCustomerBalances } from "@/lib/data/collections";
import { formatDay, formatINR } from "@/lib/format";
import { NoAccess } from "@/components/ui/no-access";

export const metadata = { title: "Customers" };

export default function CustomersPage(props: PageProps<"/customers">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CustomersPageContent {...props} />
    </Suspense>
  );
}

async function CustomersPageContent({ searchParams }: PageProps<"/customers">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "customers.view")) return <NoAccess message={t("common.noAccess")} />;

  const q = typeof params.q === "string" ? params.q : "";
  const includeArchived = params.archived === "1";
  const rows = await listCustomerBalances(session, { q, includeArchived });
  const money = can(session, "receivables.view");
  const th = "px-md py-sm text-label-md text-text-muted";

  return (
    <>
      <div className="flex flex-col gap-md lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-headline-lg">{t("customers.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("customers.subtitle")}</p>
        </div>
        <div className="flex flex-wrap gap-sm">
          {can(session, "receivables.edit") && can(session, "customers.create") && (
            <ButtonLink href="/collections/import" icon="upload_file">
              {t("collections.importInvoices")}
            </ButtonLink>
          )}
          {can(session, "customers.create") && (
            <ButtonLink href="/customers/new" variant="primary" icon="person_add">
              {t("customers.newCustomer")}
            </ButtonLink>
          )}
        </div>
      </div>

      <form role="search" className="flex flex-col gap-sm sm:flex-row sm:items-center">
        <label className="flex flex-1 items-center gap-sm">
          <span className="sr-only">{t("customers.searchPlaceholder")}</span>
          <input type="search" name="q" defaultValue={q} placeholder={t("customers.searchPlaceholder")} className={inputClass} />
        </label>
        <label className="inline-flex items-center gap-xs text-label-md text-text-muted">
          <input type="checkbox" name="archived" value="1" defaultChecked={includeArchived} />
          {t("customers.showArchived")}
        </label>
        <button type="submit" className="inline-flex min-h-11 items-center gap-xs rounded-md border border-border bg-surface px-md text-label-lg hover:bg-surface-subtle">
          <Icon name="search" className="text-[18px]" />
          {t("customers.search")}
        </button>
      </form>

      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{q ? t("customers.noResults") : t("customers.empty")}</Card>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-card border border-border bg-surface md:block">
            <table className="w-full border-collapse text-left">
              <thead className="border-b border-border bg-surface-subtle">
                <tr>
                  <th className={th}>{t("customers.colCustomer")}</th>
                  <th className={th}>{t("customers.colGstin")}</th>
                  {money && <th className={`${th} text-right`}>{t("customers.colOutstanding")}</th>}
                  {money && <th className={`${th} text-right`}>{t("customers.colOverdue")}</th>}
                  {money && <th className={th}>{t("customers.colOldest")}</th>}
                  <th className={th}>{t("customers.colNextAction")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((c) => (
                  <tr key={c.id} className="hover:bg-surface-subtle">
                    <td className="px-md py-sm">
                      <Link href={`/customers/${c.id}`} className="text-body-sm font-medium hover:underline">
                        {c.name}
                      </Link>
                      <span className="block text-label-md text-text-muted">
                        {[c.code, c.city].filter(Boolean).join(" · ")}
                        {c.archived && <Badge className="ml-xs">{t("customers.archived")}</Badge>}
                      </span>
                    </td>
                    <td className="px-md py-sm font-mono text-mono-sm">{c.gstin ?? "—"}</td>
                    {money && <td className="px-md py-sm text-right text-body-sm tabular-nums">{formatINR(c.outstanding)}</td>}
                    {money && (
                      <td className={`px-md py-sm text-right text-body-sm tabular-nums ${c.overdue > 0 ? "font-semibold text-danger" : ""}`}>
                        {formatINR(c.overdue)}
                      </td>
                    )}
                    {money && (
                      <td className="px-md py-sm">{c.oldestDays > 0 ? <Badge tone={overdueTone(c.oldestDays)}>{c.oldestDays}d</Badge> : "—"}</td>
                    )}
                    <td className="px-md py-sm font-mono text-mono-sm">{c.nextActionOn ? formatDay(c.nextActionOn) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="flex flex-col gap-sm md:hidden">
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/customers/${c.id}`} className="flex items-center justify-between gap-sm rounded-card border border-border bg-surface p-md">
                  <span className="min-w-0">
                    <span className="block truncate text-body-md font-medium">{c.name}</span>
                    <span className="block text-label-md text-text-muted">{[c.code, c.city].filter(Boolean).join(" · ")}</span>
                  </span>
                  {money && (
                    <span className="shrink-0 text-right">
                      <span className="block text-body-sm font-semibold tabular-nums">{formatINR(c.outstanding)}</span>
                      {c.oldestDays > 0 && <Badge tone={overdueTone(c.oldestDays)}>{c.oldestDays}d</Badge>}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
