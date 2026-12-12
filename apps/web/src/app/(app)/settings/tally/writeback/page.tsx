import Link from "next/link";
import { Suspense } from "react";
import { Badge, type Tone } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getWritebackSettings, listWritebacks, type WritebackStatus } from "@/lib/data/intelligence";
import { formatDate, formatINR } from "@/lib/format";
import { DecideWriteback, WritebackSettingsForm } from "./writeback-controls";

export const metadata = { title: "Tally write-back" };

const TONE: Record<WritebackStatus, Tone> = { pending: "warning", approved: "info", sending: "info", posted: "success", failed: "danger", rejected: "neutral" };

/** TALLY-10: opt-in settings, the approval queue and the reconciliation report. */
export default function WritebackPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "tally.manage")) return <NoAccess message={t("common.noAccess")} />;
  const [settings, rows] = await Promise.all([getWritebackSettings(session), listWritebacks(session)]);
  return (
    <>
      <div>
        <Link href="/settings/tally" className="text-label-md text-info hover:underline">← {t("tally.title")}</Link>
        <h1 className="text-headline-lg">{t("writeback.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("writeback.subtitle")}</p>
      </div>
      <Card>
        {settings.connected
          ? <WritebackSettingsForm enabled={settings.enabled} bankLedger={settings.bankLedger} salesLedger={settings.salesLedger} labels={m.writeback} />
          : <p className="text-body-sm text-text-muted">{t("writeback.notConnected")}</p>}
      </Card>
      <Card className="flex flex-col gap-sm">
        <CardHeader title={t("writeback.queue")} />
        {rows.length === 0 ? <p className="text-body-sm text-text-muted">{t("writeback.empty")}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-body-sm">
              <thead className="border-b border-border text-label-md text-text-muted">
                <tr>
                  <th className="py-xs pr-sm">{t("writeback.cols.kind")}</th>
                  <th className="py-xs pr-sm">{t("writeback.cols.party")}</th>
                  <th className="py-xs pr-sm text-right">{t("writeback.cols.amount")}</th>
                  <th className="py-xs pr-sm">{t("writeback.cols.status")}</th>
                  <th className="py-xs pr-sm">{t("writeback.cols.voucher")}</th>
                  <th className="py-xs pr-sm">{t("writeback.cols.requested")}</th>
                  <th className="py-xs" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((w) => (
                  <tr key={w.id} className="align-top">
                    <td className="py-xs pr-sm">
                      {t(`writeback.kinds.${w.kind}`)}
                      {w.label && <span className="block font-mono text-mono-sm text-text-muted">{w.label}</span>}
                    </td>
                    <td className="py-xs pr-sm">{w.party ?? "—"}</td>
                    <td className="py-xs pr-sm text-right tabular-nums">{w.amount !== null ? formatINR(w.amount) : "—"}</td>
                    <td className="py-xs pr-sm">
                      <Badge tone={TONE[w.status]}>{t(`writeback.status.${w.status}`)}</Badge>
                      {w.confirmedInTally && <span className="block text-label-md text-success-text">{t("writeback.confirmed")}</span>}
                      {w.needsAttention && <span className="block text-label-md text-warning-text">{t("writeback.attention")}</span>}
                      {w.lastError && w.status === "failed" && <span className="block max-w-xs text-label-md text-danger-text">{w.lastError}</span>}
                      {w.reason && <span className="block text-label-md text-text-muted">{w.reason}</span>}
                    </td>
                    <td className="py-xs pr-sm font-mono text-mono-sm">{w.voucherNumber ?? "—"}</td>
                    <td className="py-xs pr-sm text-text-muted">{formatDate(new Date(w.requestedAt), session.tenant.timezone)}</td>
                    <td className="py-xs">{(w.status === "pending" || w.status === "failed") && <DecideWriteback id={w.id} failed={w.status === "failed"} labels={m.writeback} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
