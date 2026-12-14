import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Kpi } from "@/components/ui/kpi";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getTallySettings } from "@/lib/data/tally";
import { formatDate, formatDay, formatINR, formatINRCompact } from "@/lib/format";
import { appOrigin } from "@/lib/origin";
import { ago, isStale, requestNow } from "@/lib/relative-time";
import { requestSync, revokeConnector } from "./actions";
import { ActionButton, ApproveForm, CompanyPicker, GenerateKey } from "./tally-controls";

export const metadata = { title: "Tally" };

export default function TallyPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TallyContent />
    </Suspense>
  );
}

const ONLINE_MINUTES = 3;

async function TallyContent() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "tally.manage")) return <NoAccess message={t("common.noAccess")} />;
  const [data, origin] = await Promise.all([getTallySettings(session), appOrigin()]);
  const { connector, staged, mapping, runs, unmatched } = data;
  const now = await requestNow();
  const online = Boolean(connector?.lastSeenAt && now - Date.parse(connector.lastSeenAt) < ONLINE_MINUTES * 60_000);
  const stale = connector?.status === "active" && isStale(connector.lastSuccessAt, now);
  const tz = session.tenant.timezone;

  const steps = [
    { label: t("tally.steps.install"), done: Boolean(connector?.lastSeenAt) },
    { label: t("tally.steps.company"), done: Boolean(connector?.companyName) },
    { label: t("tally.steps.mapping"), done: connector?.status === "active" },
    { label: t("tally.steps.sync"), done: Boolean(connector?.lastSuccessAt) },
  ];
  const matched = mapping.filter((r) => r.match !== "new").length;

  return (
    <>
      <header className="flex flex-col gap-xs">
        <h1 className="text-headline-lg">{t("tally.title")}</h1>
        <p className="text-body-sm text-text-muted">
          {t("tally.subtitle")}
          {connector?.companyName && ` · ${t("tally.company")}: ${connector.companyName}`}
        </p>
        <p className="inline-flex w-fit items-center gap-xs rounded-md bg-success-tint px-sm py-xs text-label-md text-success-text">
          <Icon name="lock" className="text-[16px]" />
          {t("tally.readOnly")}
        </p>
        <span className="flex flex-wrap gap-md">
          <Link href="/settings/tally/items" className="w-fit text-label-md text-info hover:underline">{t("tally.items.title")} →</Link>
          <Link href="/settings/tally/writeback" className="w-fit text-label-md text-info hover:underline">{t("writeback.title")} →</Link>
        </span>
      </header>

      <ol className="grid grid-cols-2 gap-sm lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.label} className={`flex items-center gap-sm rounded-md border px-sm py-xs text-label-md ${s.done ? "border-success bg-success-tint text-success-text" : "border-border bg-surface text-text-muted"}`}>
            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-current">{s.done ? "✓" : i + 1}</span>
            {s.label}
          </li>
        ))}
      </ol>

      {stale && (
        <p role="alert" className="flex items-center gap-sm rounded-md bg-danger-tint px-md py-sm text-label-md text-danger-text">
          <Icon name="sync_problem" className="text-[18px]" />
          {t("tally.stale")}
        </p>
      )}

      {!connector ? (
        <Card className="flex flex-col gap-md">
          <CardHeader title={t("tally.installTitle")} />
          <GenerateKey leoUrl={origin} label={t("tally.generate")} labels={m.tally} />
        </Card>
      ) : (
        <>
          {/* Connection */}
          <Card className="flex flex-col gap-md">
            <div className="flex flex-wrap items-center justify-between gap-sm">
              <div className="flex flex-col gap-xs">
                <span className="flex items-center gap-sm text-title-md">
                  <span className={`h-2.5 w-2.5 rounded-full ${online ? "bg-success" : "bg-danger"}`} aria-hidden="true" />
                  {online ? t("tally.online") : t("tally.offline")}
                  {connector.agentVersion && <span className="font-mono text-mono-sm text-text-muted">v{connector.agentVersion}</span>}
                </span>
                <span className="text-label-md text-text-muted">
                  {connector.lastSeenAt ? t("tally.lastSeen", { when: ago(connector.lastSeenAt, t, now) }) : t("tally.neverSeen")} ·{" "}
                  <span className="font-mono">{t("tally.keyHint", { hint: connector.keyHint })}</span>
                </span>
              </div>
              <div className="flex flex-wrap gap-sm">
                <ActionButton action={revokeConnector} label={t("tally.revoke")} icon="link_off" variant="ghost" confirmText={t("tally.revokeHint")} danger />
              </div>
            </div>
            {connector.lastSeenAt && connector.tallyReachable === false && (
              <p className="rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text">{t("tally.tallyUnreachable")}</p>
            )}
            <details>
              <summary className="cursor-pointer text-label-md text-info">{t("tally.regenerate")}</summary>
              <div className="mt-sm flex flex-col gap-sm">
                <p className="text-body-sm text-text-muted">{t("tally.regenerateHint")}</p>
                <GenerateKey leoUrl={origin} label={t("tally.regenerate")} labels={m.tally} variant="secondary" />
              </div>
            </details>
          </Card>

          {/* Step 2: company */}
          {connector.lastSeenAt && !connector.companyName && (
            <Card>
              {connector.companies.length > 0 ? (
                <CompanyPicker companies={connector.companies} labels={m.tally} />
              ) : (
                <p className="text-body-sm text-text-muted">{t("tally.noCompanies")}</p>
              )}
            </Card>
          )}

          {/* Step 3: mapping preview and approval */}
          {connector.status === "awaiting_mapping" && connector.companyName && (
            staged ? (
              <section className="flex flex-col gap-md">
                <div className="grid grid-cols-1 gap-md sm:grid-cols-2 lg:grid-cols-5">
                  <Kpi label={t("tally.customers")} value={String(staged.ledgers)} />
                  <Kpi label={t("tally.suppliers")} value={String(staged.suppliers)} />
                  <Kpi label={t("tally.items.stockItems")} value={String(staged.stockItems)} />
                  <Kpi label={t("tally.openInvoices")} value={String(staged.bills)} />
                  <Kpi label={t("tally.receivables")} value={formatINRCompact(staged.pendingPaise)} />
                </div>
                {staged.stockItems > 0 && (
                  <Link href="/settings/tally/items" className="w-fit rounded-md bg-info-tint px-md py-sm text-label-md text-info-text hover:underline">
                    {t("tally.items.checkBeforeApprove")} →
                  </Link>
                )}
                <Card className="flex flex-col gap-sm p-0">
                  <div className="flex flex-wrap items-center justify-between gap-sm px-md pt-md">
                    <h2 className="text-title-md">{t("tally.previewTitle")}</h2>
                    <span className="text-label-md text-text-muted">{t("tally.previewCounts", { matched, new: mapping.length - matched })}</span>
                  </div>
                  <div className="max-h-96 overflow-auto">
                    <table className="w-full border-collapse text-left text-body-sm">
                      <thead className="sticky top-0 border-b border-border bg-surface-subtle text-label-md text-text-muted">
                        <tr>
                          <th className="px-md py-sm">{t("tally.colLedger")}</th>
                          <th className="px-md py-sm">GSTIN</th>
                          <th className="px-md py-sm">{t("tally.colMatch")}</th>
                          <th className="px-md py-sm">{t("tally.colCustomer")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {mapping.map((r) => (
                          <tr key={r.ledger}>
                            <td className="px-md py-xs">{r.ledger}</td>
                            <td className="px-md py-xs font-mono text-mono-sm">{r.gstin ?? "—"}</td>
                            <td className="px-md py-xs">
                              <Badge tone={r.match === "new" ? "info" : r.match === "name" ? "warning" : "success"}>{t(`tally.match.${r.match}`)}</Badge>
                            </td>
                            <td className="px-md py-xs text-text-muted">{r.customerName ?? "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-md pb-md">
                    <ApproveForm manualOpen={staged.manualOpen} labels={m.tally} />
                  </div>
                </Card>
              </section>
            ) : (
              <Card className="flex flex-wrap items-center justify-between gap-sm">
                <p className="text-body-sm text-text-muted">{t("tally.waitingData")}</p>
                <div className="flex gap-sm">
                  <ActionButton action={requestSync} label={t("tally.syncNow")} icon="sync" />
                  <Link href="/settings/tally" className="inline-flex items-center rounded-md px-md py-sm text-label-lg text-info hover:underline">{t("tally.refresh")}</Link>
                </div>
              </Card>
            )
          )}

          {/* Health (TALLY-08) */}
          {connector.status === "active" && (
            <Card className="flex flex-col gap-md">
              <CardHeader title={t("tally.healthTitle")} action={<ActionButton action={requestSync} label={t("tally.syncNow")} icon="sync" />} />
              <dl className="grid gap-md text-body-sm sm:grid-cols-2">
                <div>
                  <dt className="text-label-md text-text-muted">{t("tally.lastSync")}</dt>
                  <dd className={stale ? "text-danger-text" : ""}>
                    {connector.lastSuccessAt ? `${formatDate(new Date(connector.lastSuccessAt), tz)} · ${ago(connector.lastSuccessAt, t, now)}` : t("tally.never")}
                  </dd>
                </div>
                {connector.lastError && (
                  <div>
                    <dt className="text-label-md text-text-muted">{t("tally.lastError")}</dt>
                    <dd className="text-warning-text">{connector.lastError}</dd>
                  </div>
                )}
              </dl>
            </Card>
          )}
        </>
      )}

      {runs.length > 0 && (
        <section className="flex flex-col gap-sm">
          <h2 className="text-title-md">{t("tally.runsTitle")}</h2>
          <div className="overflow-x-auto rounded-card border border-border bg-surface">
            <table className="w-full border-collapse text-left text-body-sm">
              <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
                <tr>
                  <th className="px-md py-sm">{t("tally.colStarted")}</th>
                  <th className="px-md py-sm">{t("tally.colStatus")}</th>
                  <th className="px-md py-sm">{t("tally.colRecords")}</th>
                  <th className="px-md py-sm">{t("tally.colErrors")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {runs.map((r) => {
                  const sum = (prefix: string) =>
                    Object.entries(r.counts).filter(([k]) => k.startsWith(prefix) && !k.endsWith("_failed") && !k.endsWith("_matched") && !k.endsWith("_skipped")).reduce((s, [, v]) => s + v, 0);
                  const failed = Object.entries(r.counts).filter(([k]) => k.endsWith("_failed")).reduce((s, [, v]) => s + v, 0);
                  return (
                    <tr key={r.id} className="align-top">
                      <td className="px-md py-sm font-mono text-mono-sm">{ago(r.startedAt, t, now)}</td>
                      <td className="px-md py-sm">
                        <Badge tone={r.status === "applied" ? "success" : r.status === "failed" ? "danger" : r.status === "staged" ? "warning" : "neutral"}>
                          {t(`tally.runStatus.${r.status as "applied"}`)}
                        </Badge>
                      </td>
                      <td className="px-md py-sm text-text-muted">
                        {r.status === "applied" ? t("tally.records", { ledgers: sum("ledgers"), suppliers: sum("suppliers"), bills: sum("bills"), receipts: sum("receipts"), creditNotes: sum("credit_notes"), stockItems: sum("stock_items") }) : "—"}
                      </td>
                      <td className="px-md py-sm text-text-muted">
                        {r.error ?? (failed > 0 ? (
                          <details>
                            <summary className="cursor-pointer text-warning-text">{failed}</summary>
                            <ul className="mt-xs list-disc pl-lg text-label-md">
                              {r.errors.slice(0, 20).map((e, i) => <li key={i}>{e.kind}: {e.item} — {e.error}</li>)}
                            </ul>
                          </details>
                        ) : "—")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {connector?.status === "active" && (
        <section className="flex flex-col gap-sm">
          <h2 className="text-title-md">{t("tally.reconcileTitle")}</h2>
          <p className="text-body-sm text-text-muted">{t("tally.reconcileHint")}</p>
          {unmatched.length === 0 ? (
            <p className="text-body-sm text-text-muted">{t("tally.reconcileNone")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-card border border-border bg-surface">
              {unmatched.map((u) => (
                <li key={u.id}>
                  <Link href={`/customers/${u.customerId}?tab=receipts`} className="flex flex-wrap items-center justify-between gap-sm px-md py-sm hover:bg-surface-subtle">
                    <span>
                      <span className="block text-body-sm font-medium">{u.customerName}</span>
                      <span className="block font-mono text-mono-sm text-text-muted">{formatDay(u.receivedOn)} · {u.reference ?? "—"}</span>
                    </span>
                    <span className="text-body-sm font-semibold tabular-nums">{formatINR(u.amountPaise)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
