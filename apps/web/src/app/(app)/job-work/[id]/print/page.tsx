import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { PrintButton } from "@/components/ui/print-button";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getChallan } from "@/lib/data/operate";
import { formatDay, formatNumber } from "@/lib/format";

export const metadata = { title: "Delivery challan" };

/** JOB-02: the delivery challan that travels with goods sent for job work. */
export default function PrintChallanPage(props: PageProps<"/job-work/[id]/print">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/job-work/[id]/print">) {
  const [{ t }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const c = await getChallan(session, id);
  if (!c) notFound();
  const tenant = session.tenant;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-md">
      <div className="flex justify-end print:hidden"><PrintButton label={t("jobWork.print")} /></div>
      <article className="flex flex-col gap-md rounded-card border border-border bg-surface p-lg print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-md border-b border-border pb-md">
          <div>
            <p className="text-title-md">{tenant.legal_name ?? tenant.name}</p>
            {tenant.gstin && <p className="font-mono text-mono-sm">GSTIN {tenant.gstin}</p>}
            {tenant.address && <p className="max-w-xs text-body-sm text-text-muted">{tenant.address}</p>}
          </div>
          <div className="text-right">
            <p className="text-headline-md">{t("jobWork.challanTitle")}</p>
            <p className="font-mono text-mono-sm">{c.number}</p>
            <p className="text-body-sm">{t("jobWork.sentOn")}: {formatDay(c.sentOn)}</p>
            {c.vehicleNo && <p className="text-body-sm">{t("jobWork.vehicle")}: <span className="font-mono">{c.vehicleNo}</span></p>}
          </div>
        </header>
        <section className="grid gap-md sm:grid-cols-2">
          <div>
            <p className="text-label-md text-text-muted">{t("jobWork.worker")}</p>
            <p className="text-body-md font-medium">{c.supplierName}</p>
            {c.supplier.gstin && <p className="font-mono text-mono-sm">GSTIN {c.supplier.gstin}</p>}
            {c.supplier.address && <p className="max-w-sm text-body-sm text-text-muted">{c.supplier.address}</p>}
          </div>
          <div>
            <p className="text-label-md text-text-muted">{t("jobWork.process")}</p>
            <p className="text-body-md">{c.process}</p>
            {c.expectedReturnOn && <p className="text-body-sm">{t("jobWork.expectedReturn")}: {formatDay(c.expectedReturnOn)}</p>}
            {c.chargesRef && <p className="text-body-sm">{t("jobWork.chargesRef")}: {c.chargesRef}</p>}
          </div>
        </section>
        <table className="w-full border-collapse text-left text-body-sm">
          <thead className="border-b border-border text-label-md text-text-muted">
            <tr>
              <th className="py-xs pr-sm">#</th>
              <th className="py-xs pr-sm">{t("jobWork.cols.item")}</th>
              <th className="py-xs pr-sm">HSN</th>
              <th className="py-xs text-right">{t("sales.lines.qty")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {c.lines.map((l, i) => (
              <tr key={l.id}>
                <td className="py-xs pr-sm text-text-muted">{i + 1}</td>
                <td className="py-xs pr-sm">{l.itemName}</td>
                <td className="py-xs pr-sm font-mono text-mono-sm">{l.hsn ?? "—"}</td>
                <td className="py-xs text-right tabular-nums">{formatNumber(l.qtySent)} {l.unitSent}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-label-md text-text-muted">{t("jobWork.legalNote")}</p>
        <div className="mt-xl grid grid-cols-2 gap-md text-label-md text-text-muted">
          <p className="border-t border-border pt-xs">{c.supplierName}</p>
          <p className="border-t border-border pt-xs text-right">{tenant.legal_name ?? tenant.name}</p>
        </div>
      </article>
    </div>
  );
}
