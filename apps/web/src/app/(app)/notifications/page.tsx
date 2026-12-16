import Link from "next/link";
import { Suspense } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { getSession } from "@/lib/auth/session";
import { getMyDigest, getNotifications } from "@/lib/data/messaging";
import { formatDate, formatINR } from "@/lib/format";
import { markAllNotificationsRead } from "@/lib/messaging/actions";
import { formatIndianMobile } from "@/lib/validation";
import { DigestForm } from "./digest-form";

export const metadata = { title: "Notifications" };

const ICONS: Record<string, string> = {
  follow_up_due: "event",
  promise_broken: "event_busy",
  collector_assigned: "person_pin",
  message_failed: "sms_failed",
  customer_replied: "mark_chat_read",
  customer_opted_out: "unsubscribe",
  tally_stale: "sync_problem",
  approval_requested: "approval",
  approval_decided: "task_alt",
  payment_received: "payments",
  billing_issue: "credit_card_off",
};

export default function NotificationsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NotificationsContent />
    </Suspense>
  );
}

async function NotificationsContent() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const [items, digest] = await Promise.all([getNotifications(session), getMyDigest(session)]);
  const unread = items.some((n) => !n.read);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="text-headline-lg">{t("notifications.title")}</h1>
        {unread && (
          <form action={markAllNotificationsRead}>
            <button type="submit" className="text-label-lg text-info hover:underline">{t("notifications.markAllRead")}</button>
          </form>
        )}
      </div>

      {items.length === 0 ? (
        <Card className="py-lg text-center text-body-sm text-text-muted">{t("notifications.empty")}</Card>
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {items.map((n) => {
            const params = { ...n.params, amount: n.params.amount_paise !== undefined ? formatINR(Number(n.params.amount_paise)) : "" };
            // A decided approval reads differently when it was turned down.
            const kind = n.kind === "approval_decided" && String(n.params.approved) === "false" ? "approval_rejected" : n.kind;
            const text = t(`notifications.kinds.${kind as "follow_up_due"}`, params as Record<string, string>);
            const body = (
              <span className="flex items-start gap-md px-md py-sm">
                <Icon name={ICONS[n.kind] ?? "notifications"} className={`mt-0.5 text-[20px] ${n.read ? "text-text-muted" : "text-kesarix-orange"}`} />
                <span className="flex-1">
                  <span className={`block text-body-sm ${n.read ? "text-text-muted" : "font-medium"}`}>{text}</span>
                  <span className="block text-label-md text-text-muted">{formatDate(new Date(n.createdAt), session.tenant.timezone)}</span>
                </span>
              </span>
            );
            return <li key={n.id}>{n.link ? <Link href={n.link} className="block hover:bg-surface-subtle">{body}</Link> : body}</li>;
          })}
        </ul>
      )}

      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("notifications.digestTitle")} />
        {digest.phone ? (
          <>
            <p className="text-body-sm text-text-muted">{t("notifications.digestHint", { phone: formatIndianMobile(digest.phone) })}</p>
            <DigestForm enabled={digest.enabled} time={digest.time} labels={{ on: t("notifications.digestOn"), at: t("notifications.digestTime"), save: t("notifications.digestSave") }} />
          </>
        ) : (
          <p className="text-body-sm text-text-muted">{t("notifications.noPhone")}</p>
        )}
      </Card>
    </>
  );
}
