import Link from "next/link";
import { Suspense } from "react";
import { challanTone } from "@/components/purchasing/status";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getJobWorkReturnDays, listChallans, listJobWorkPending } from "@/lib/data/operate";
import { formatDay, formatNumber } from "@/lib/format";

export const metadata = { title: "Job Work" };

export default function JobWorkPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const [pending, challans, days] = await Promise.all([listJobWorkPending(session), listChallans(session), getJobWorkReturnDays(session)]);
  const th = "px-md py-sm";
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <div>
          <h1 className="text-headline-lg">{t("jobWork.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("jobWork.subtitle")}</p>
        </div>
        {can(session, "inventory.move") && <ButtonLink href="/job-work/new" variant="primary" icon="add">{t("jobWork.new")}</ButtonLink>}
      </div>
      <section className="flex flex-col gap-sm">
        <h2 className="text-title-md">{t("jobWork.pending")}</h2>
        {pending.length === 0 ? (
          <Card className="py-xl text-center text-body-sm text-text-muted">{t("jobWork.noPending")}</Card>
        ) : (
          <div className="overflow-x-auto rounded-card border border-border bg-surface">
            <table className="w-full border-collapse text-left text-body-sm">
              <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
                <tr>
                  <th className={th}>{t("jobWork.cols.challan")}</th>
                  <th className={th}>{t("jobWork.cols.worker")}</th>
                  <th className={th}>{t("jobWork.cols.item")}</th>
                  <th className={`${th} text-right`}>{t("jobWork.cols.pending")}</th>
                  <th className={`${th} text-right`}>{t("jobWork.cols.daysOut")}</th>
                  <th className={th}>{t("jobWork.cols.deadline")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pending.map((p) => (
                  <tr key={p.lineId} className="hover:bg-surface-subtle">
                    <td className="px-md py-sm">
                      <Link href={`/job-work/${p.challanId}`} className="font-mono text-mono-sm hover:underline">{p.number}</Link>
                      <span className="block text-label-md text-text-muted">{p.process}</span>
                    </td>
                    <td className="px-md py-sm">{p.supplierName}</td>
                    <td className="px-md py-sm">{p.itemName}</td>
                    <td className="px-md py-sm text-right tabular-nums">{formatNumber(p.pending)} {p.unit}</td>
                    <td className="px-md py-sm text-right tabular-nums">{p.daysOut}</td>
                    <td className="px-md py-sm">
                      <span className="font-mono text-mono-sm">{formatDay(p.returnDeadline)}</span>
                      {p.deadlineNear && <Badge tone="danger" className="ml-xs">{t("jobWork.deadlineNear")}</Badge>}
                      {p.isOverdue && <Badge tone="warning" className="ml-xs">{t("jobWork.overdue")}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-label-md text-text-muted">{t("jobWork.deadlineNote", { days })}</p>
      </section>
      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("jobWork.challans")} />
        {challans.length === 0 ? <p className="text-body-sm text-text-muted">{t("jobWork.noPending")}</p> : (
          <ul className="divide-y divide-border">
            {challans.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-sm py-sm text-body-sm">
                <Link href={`/job-work/${c.id}`} className="font-mono text-mono-sm hover:underline">{c.number}</Link>
                <span className="min-w-0 flex-1 truncate">{c.supplierName} · {c.process}</span>
                <span className="text-text-muted">{formatDay(c.sentOn)}</span>
                <Badge tone={challanTone(c.status)}>{t(`jobWork.status.${c.status}`)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
