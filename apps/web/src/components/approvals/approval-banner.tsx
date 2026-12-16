import { ActionForm } from "@/components/ui/action-form";
import type { Translate } from "@/i18n/config";
import { cancelApproval } from "@/lib/operate/admin-actions";
import type { ApprovalRequest } from "@/lib/data/admin";

/** QUO-11 / CRED-03: where a quotation's or order's approval stands, on its page. */
export function ApprovalBanner({ approval, t, canWithdraw, path, showApproved = false }: {
  approval: ApprovalRequest | null;
  t: Translate;
  /** The requester may withdraw a request that is still waiting. */
  canWithdraw: boolean;
  path: string;
  showApproved?: boolean;
}) {
  if (!approval || approval.status === "cancelled" || (approval.status === "approved" && !showApproved)) return null;
  if (approval.status === "approved") {
    return <p role="status" className="rounded-md bg-success-tint px-md py-sm text-label-md text-success-text">{t("admin.approvals.approved")}</p>;
  }
  if (approval.status === "rejected") {
    return <p role="alert" className="rounded-md bg-danger-tint px-md py-sm text-label-md text-danger-text">{t("admin.approvals.rejected", { note: approval.decisionNote ?? "" })}</p>;
  }
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-sm rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text">
      <span>
        {t("admin.approvals.waiting", { reason: approval.reason })}
        {approval.requestNote && <span className="block">{t("admin.approvals.requestNote", { note: approval.requestNote })}</span>}
      </span>
      {canWithdraw && (
        <ActionForm action={cancelApproval} hidden={{ requestId: approval.id, path }} submit={t("admin.approvals.withdraw")} variant="ghost" className="flex flex-col gap-xs" />
      )}
    </div>
  );
}
