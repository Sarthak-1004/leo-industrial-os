import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { inputClass } from "@/components/ui/field";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { approvalPermissions, listApprovals, type ApprovalRequest } from "@/lib/data/admin";
import { formatDate, formatINR } from "@/lib/format";
import { decideApproval } from "@/lib/operate/admin-actions";

export const metadata = { title: "Approvals" };

export default function ApprovalsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

const TONE = { pending: "warning", approved: "success", rejected: "danger", cancelled: "neutral" } as const;

/** QUO-11 / CRED-03: the approval queue. Approvers decide here; others see their own requests. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const approver = approvalPermissions(session);
  if (approver.length === 0 && !can(session, "quotations.create") && !can(session, "orders.create")) {
    return <NoAccess message={t("common.noAccess")} />;
  }
  const { pending, decided, names } = await listApprovals(session);
  const mayDecide = (a: ApprovalRequest) => approver.includes(a.kind === "quotation" ? "quotations.approve" : "credit.approve");
  const href = (a: ApprovalRequest) => (a.kind === "quotation" ? `/sales/quotations/${a.entityId}` : `/sales/orders/${a.entityId}`);

  const summary = (a: ApprovalRequest) => (
    <div className="flex flex-col gap-xs">
      <p className="flex flex-wrap items-center gap-sm">
        <Badge tone={TONE[a.status]}>{t(`admin.approvals.status.${a.status}`)}</Badge>
        <span className="text-label-md text-text-muted">{t(`admin.approvals.kinds.${a.kind}`)}</span>
        <Link href={href(a)} className="font-mono text-label-lg hover:underline">{a.params.number ?? t("admin.approvals.open")}</Link>
        {a.params.customer && <span className="text-body-sm">{a.params.customer}</span>}
      </p>
      <p className="text-body-sm">
        {t("admin.approvals.reason", { reason: a.reason })}
        {a.params.total_paise !== undefined && ` · ${t("admin.approvals.total", { amount: formatINR(Number(a.params.total_paise)) })}`}
        {a.params.max_discount !== undefined && Number(a.params.max_discount) > 0 && ` · ${t("admin.approvals.maxDiscount", { pct: Number(a.params.max_discount) })}`}
      </p>
      {a.requestNote && <p className="text-body-sm text-text-muted">{t("admin.approvals.requestNote", { note: a.requestNote })}</p>}
      <p className="text-label-md text-text-muted">
        {t("admin.approvals.askedBy", { name: names.get(a.requestedBy ?? "") ?? "—", when: formatDate(new Date(a.requestedAt), session.tenant.timezone) })}
      </p>
      {a.decisionNote && <p className="text-body-sm">{a.decisionNote}</p>}
    </div>
  );

  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("admin.approvals.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("admin.approvals.subtitle")}</p>
      </header>
      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("admin.approvals.pending")} />
        {pending.length === 0 ? <p className="text-body-sm text-text-muted">{t("admin.approvals.noPending")}</p> : (
          <ul className="flex flex-col divide-y divide-border">
            {pending.map((a) => (
              <li key={a.id} className="flex flex-col gap-sm py-sm">
                {summary(a)}
                {mayDecide(a) && !session.demo && (
                  <div className="flex flex-wrap items-end gap-sm">
                    <ActionForm action={decideApproval} hidden={{ requestId: a.id, decision: "approve" }} submit={t("admin.approvals.approve")} icon="task_alt" className="flex flex-col gap-xs" />
                    <ActionForm action={decideApproval} hidden={{ requestId: a.id, decision: "reject" }} submit={t("admin.approvals.reject")} variant="secondary" className="flex flex-1 flex-wrap items-end gap-sm">
                      <input name="note" aria-label={t("admin.approvals.note")} placeholder={t("admin.approvals.note")} maxLength={500} className={`${inputClass} max-w-md flex-1`} />
                    </ActionForm>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {decided.length > 0 && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("admin.approvals.decided")} />
          <ul className="flex flex-col divide-y divide-border">
            {decided.map((a) => <li key={a.id} className="py-sm">{summary(a)}</li>)}
          </ul>
        </Card>
      )}
    </>
  );
}
