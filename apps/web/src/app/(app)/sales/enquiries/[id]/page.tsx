import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { DraftComposer } from "@/components/ai/draft-composer";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { getEnquiry } from "@/lib/data/sales";
import { formatDate, formatDay, formatINR, todayIso } from "@/lib/format";
import { formatIndianMobile } from "@/lib/validation";
import { AssignOwner, ConvertProspect, EnquiryControls } from "./enquiry-controls";
import { AttachmentsCard } from "@/components/attachments/attachments-card";

export const metadata = { title: "Enquiry" };

export default function EnquiryPage(props: PageProps<"/sales/enquiries/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/sales/enquiries/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "enquiries.view")) return <NoAccess message={t("common.noAccess")} />;
  const [data, members] = await Promise.all([getEnquiry(session, id), listMembers(session)]);
  if (!data) notFound();
  const { enquiry: e, lines, events, quotations } = data;
  const name = new Map(members.map((x) => [x.userId, x.name]));
  const canEdit = can(session, "enquiries.edit");
  const today = todayIso(session.tenant.timezone);

  return (
    <>
      <div className="flex flex-col gap-md lg:flex-row lg:items-start lg:justify-between">
        <div className="flex flex-col gap-xs">
          <p className="font-mono text-mono-sm text-text-muted">{e.number}</p>
          <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
            {e.customerId ? <Link href={`/customers/${e.customerId}`} className="hover:underline">{e.customerName}</Link> : e.customerName}
            <Badge tone={e.stage === "won" ? "success" : e.stage === "lost" ? "danger" : "info"}>{t(`sales.stages.${e.stage}`)}</Badge>
            {e.isProspect && <Badge>{t("sales.enquiries.prospect")}</Badge>}
          </h1>
          <p className="text-body-sm text-text-muted">
            {t(`sales.sources.${e.source as "phone"}`)}
            {e.expectedValue ? ` · ${formatINR(e.expectedValue)}` : ""}
            {e.prospectPhone ? ` · ${formatIndianMobile(e.prospectPhone)}` : ""}
            {e.nextFollowUpOn ? ` · ${t("sales.enquiries.nextFollowUp")}: ${formatDay(e.nextFollowUpOn)}` : ""}
          </p>
          {e.lostReason && <p className="text-body-sm text-danger-text">{t("sales.enquiries.lostReason")} {e.lostReason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-sm">
          {canEdit && <AssignOwner enquiryId={e.id} ownerId={e.ownerId} members={members} label={t("sales.enquiries.assign")} />}
          {e.isProspect && can(session, "customers.create") && canEdit && <ConvertProspect enquiryId={e.id} label={t("sales.enquiries.makeCustomer")} />}
          {!e.isProspect && can(session, "quotations.create") && e.stage !== "won" && e.stage !== "lost" && (
            <ButtonLink href={`/sales/quotations/new?customer=${e.customerId}&enquiry=${e.id}`} variant="primary" icon="request_quote">
              {t("sales.enquiries.createQuotation")}
            </ButtonLink>
          )}
        </div>
      </div>

      <Card className="flex flex-col gap-sm">
        <p className="whitespace-pre-wrap text-body-md">{e.requirement}</p>
        {lines.length > 0 && (
          <ul className="list-disc pl-lg text-body-sm">
            {lines.map((l) => <li key={l.id}>{l.description}{l.qty ? ` – ${l.qty} ${l.unit ?? ""}` : ""}</li>)}
          </ul>
        )}
      </Card>

      {canEdit && !["won", "lost"].includes(e.stage) && (
        <DraftComposer kind="enquiry_follow_up" id={e.id} label={t("drafts.titleEnquiry")} labels={m.drafts} />
      )}

      {canEdit && <EnquiryControls enquiryId={e.id} stage={e.stage} today={today} labels={m.sales.enquiries} stageLabels={m.sales.stages} />}

      {quotations.length > 0 && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("sales.tabs.quotations")} />
          <ul className="divide-y divide-border">
            {quotations.map((q) => (
              <li key={q.id}>
                <Link href={`/sales/quotations/${q.id}`} className="flex items-center justify-between gap-sm py-sm hover:bg-surface-subtle">
                  <span className="font-mono text-mono-sm">{q.number} v{q.version}</span>
                  <span className="flex items-center gap-sm">
                    <Badge>{t(`sales.quoteStatus.${q.status}`)}</Badge>
                    <span className="tabular-nums">{formatINR(q.total)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("sales.enquiries.history")} />
        <ol className="flex flex-col">
          {events.map((ev) => (
            <li key={ev.id} className="border-b border-border py-sm last:border-0">
              <p className="text-body-sm font-medium">
                {ev.kind === "stage"
                  ? t("sales.enquiries.events.stage", { from: ev.fromStage ? t(`sales.stages.${ev.fromStage as "new"}`) : "—", to: t(`sales.stages.${ev.toStage as "new"}`) })
                  : ev.kind === "owner"
                    ? `${t("sales.enquiries.events.owner")}: ${name.get(ev.note ?? "") ?? ""}`
                    : t(`sales.enquiries.events.${ev.kind as "call"}`)}
              </p>
              {ev.note && ev.kind !== "owner" && <p className="text-body-sm text-text-muted">{ev.note}</p>}
              <p className="text-label-md text-text-muted">
                {formatDate(new Date(ev.occurredAt), session.tenant.timezone)}
                {ev.actorId && name.get(ev.actorId) ? ` · ${name.get(ev.actorId)}` : ""}
                {ev.nextFollowUpOn ? ` · ${t("sales.enquiries.nextFollowUp")}: ${formatDay(ev.nextFollowUpOn)}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </Card>
      <AttachmentsCard session={session} type="enquiry" entityId={id} t={t} labels={m.attachments} />
    </>
  );
}
