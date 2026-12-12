import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listSuppliers } from "@/lib/data/operate";

export const metadata = { title: "Suppliers" };

export default function SuppliersPage(props: PageProps<"/purchasing/suppliers">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/purchasing/suppliers">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "purchasing.view") && !can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const all = await listSuppliers(session);
  const q = typeof params.q === "string" ? params.q.toLowerCase() : "";
  const rows = all.filter((s) => !q || [s.name, s.code, s.city, s.gstin].some((v) => v?.toLowerCase().includes(q)));
  const canEdit = can(session, "purchasing.create") || can(session, "inventory.move");
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="text-headline-lg">{t("suppliers.title")}</h1>
        <div className="flex items-center gap-sm">
          <form role="search">
            <input type="search" name="q" defaultValue={q} aria-label={t("customers.search")} placeholder={t("customers.search")} className="rounded-md border border-border-strong bg-surface px-sm py-xs text-body-sm" />
          </form>
          {canEdit && <ButtonLink href="/purchasing/suppliers/new" variant="primary" icon="add">{t("suppliers.new")}</ButtonLink>}
        </div>
      </div>
      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("suppliers.empty")}</Card>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left text-body-sm">
            <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
              <tr>
                <th className="px-md py-sm">{t("suppliers.name")}</th>
                <th className="px-md py-sm">{t("suppliers.city")}</th>
                <th className="px-md py-sm">{t("suppliers.gstin")}</th>
                <th className="px-md py-sm">{t("suppliers.contact")}</th>
                <th className="px-md py-sm text-right">{t("suppliers.terms")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((s) => (
                <tr key={s.id} className="hover:bg-surface-subtle">
                  <td className="px-md py-sm">
                    <Link href={`/purchasing/suppliers/${s.id}`} className="font-medium hover:underline">{s.name}</Link>
                    {s.isJobWorker && <Badge tone="brand" className="ml-xs">{t("suppliers.jobWorkerBadge")}</Badge>}
                    {s.code && <span className="block font-mono text-mono-sm text-text-muted">{s.code}</span>}
                  </td>
                  <td className="px-md py-sm text-text-muted">{s.city ?? "—"}</td>
                  <td className="px-md py-sm font-mono text-mono-sm">{s.gstin ?? "—"}</td>
                  <td className="px-md py-sm text-text-muted">{[s.contactName, s.phone].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-md py-sm text-right tabular-nums">{s.paymentTermsDays}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
