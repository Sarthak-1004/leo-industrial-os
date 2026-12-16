import { notFound } from "next/navigation";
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
import { getChallan, listItemOptions, listLocations } from "@/lib/data/operate";
import { addDaysIso, formatDay, formatNumber, todayIso } from "@/lib/format";
import { ReturnForm } from "./return-form";
import { AttachmentsCard } from "@/components/attachments/attachments-card";

export const metadata = { title: "Job-work challan" };

export default function ChallanPage(props: PageProps<"/job-work/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/job-work/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const c = await getChallan(session, id);
  if (!c) notFound();
  const open = c.status === "open" || c.status === "partially_returned";
  const canReturn = open && can(session, "inventory.move");
  const [items, godowns] = canReturn ? await Promise.all([listItemOptions(session), listLocations(session)]) : [[], []];
  const pendingOf = (l: (typeof c.lines)[number]) => Math.max(l.qtyBase - l.settled - l.scrap, 0);
  const lineName = new Map(c.lines.map((l) => [l.id, l.itemName]));
  const deadline = addDaysIso(c.sentOn, c.returnDays);
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
            <span className="font-mono">{c.number}</span>
            <Badge tone={challanTone(c.status)}>{t(`jobWork.status.${c.status}`)}</Badge>
          </h1>
          <p className="text-body-sm text-text-muted">
            <Link href={`/purchasing/suppliers/${c.supplierId}`} className="hover:underline">{c.supplierName}</Link> · {c.process}
          </p>
        </div>
        <ButtonLink href={`/job-work/${c.id}/print`} icon="print">{t("jobWork.print")}</ButtonLink>
      </div>
      <div className="grid gap-md lg:grid-cols-[1fr_380px]">
        <div className="flex flex-col gap-md">
          <Card className="grid gap-md text-body-sm sm:grid-cols-3">
            <div><p className="text-label-md text-text-muted">{t("jobWork.sentOn")}</p><p>{formatDay(c.sentOn)}</p></div>
            <div><p className="text-label-md text-text-muted">{t("jobWork.expectedReturn")}</p><p>{c.expectedReturnOn ? formatDay(c.expectedReturnOn) : "—"}</p></div>
            <div><p className="text-label-md text-text-muted">{t("jobWork.cols.deadline")}</p><p className="font-mono">{formatDay(deadline)}</p></div>
            <div><p className="text-label-md text-text-muted">{t("jobWork.from")}</p><p>{c.fromLocationName}</p></div>
            {c.vehicleNo && <div><p className="text-label-md text-text-muted">{t("jobWork.vehicle")}</p><p className="font-mono">{c.vehicleNo}</p></div>}
            {c.chargesRef && <div><p className="text-label-md text-text-muted">{t("jobWork.chargesRef")}</p><p>{c.chargesRef}</p></div>}
            {c.notes && <div className="sm:col-span-3"><p className="text-label-md text-text-muted">{t("jobWork.notes")}</p><p className="whitespace-pre-line">{c.notes}</p></div>}
          </Card>
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("jobWork.lines")} />
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-body-sm">
                <thead className="border-b border-border text-label-md text-text-muted">
                  <tr>
                    <th className="py-xs pr-sm">{t("jobWork.cols.item")}</th>
                    <th className="py-xs pr-sm text-right">{t("jobWork.sent")}</th>
                    <th className="py-xs pr-sm text-right">{t("jobWork.settled")}</th>
                    <th className="py-xs pr-sm text-right">{t("jobWork.scrapCol")}</th>
                    <th className="py-xs text-right">{t("jobWork.cols.pending")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {c.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-xs pr-sm">{l.itemName}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.qtySent)} {l.unitSent}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.settled)} {l.baseUnit}</td>
                      <td className="py-xs pr-sm text-right tabular-nums">{formatNumber(l.scrap)} {l.baseUnit}</td>
                      <td className="py-xs text-right tabular-nums font-medium">{formatNumber(pendingOf(l))} {l.baseUnit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card className="flex flex-col gap-sm">
            <CardHeader title={t("jobWork.returns")} />
            {c.returns.length === 0 ? <p className="text-body-sm text-text-muted">—</p> : (
              <ul className="flex flex-col gap-sm">
                {c.returns.map((r) => (
                  <li key={r.id} className="rounded-md border border-border p-sm text-body-sm">
                    <p className="flex justify-between gap-sm font-medium"><span>{lineName.get(r.lineId)}</span><span className="text-label-md text-text-muted">{formatDay(r.receivedOn)}</span></p>
                    <p className="text-label-md text-text-muted">
                      {t("jobWork.settled")} {formatNumber(r.consumed)} · {t("jobWork.scrapCol")} {formatNumber(r.scrap)}
                      {r.outputQty !== null && ` · ${t("jobWork.output")}: ${r.outputItemName ?? ""} ${formatNumber(r.outputQty)} ${r.outputUnit ?? ""}`}
                    </p>
                    {r.notes && <p className="text-label-md">{r.notes}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="flex flex-col gap-md">
          {canReturn && (
            <Card className="flex flex-col gap-sm">
              <CardHeader title={t("jobWork.returnTitle")} />
              <ReturnForm
                challanId={c.id}
                lines={c.lines.filter((l) => pendingOf(l) > 0).map((l) => ({ id: l.id, itemId: l.itemId, itemName: l.itemName, baseUnit: l.baseUnit, pending: pendingOf(l) }))}
                items={items}
                godowns={godowns}
                today={todayIso(session.tenant.timezone)}
                labels={m.jobWork}
                batchLabels={m.batches}
                receivedOnLabel={m.purchasing.receivedOn}
              />
            </Card>
          )}
          <p className="text-label-md text-text-muted">{t("jobWork.deadlineNote", { days: c.returnDays })}</p>
        </div>
      </div>
      <AttachmentsCard session={session} type="job_work_challan" entityId={id} t={t} labels={m.attachments} />
    </>
  );
}
