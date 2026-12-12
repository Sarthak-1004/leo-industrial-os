import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { type Enquiry, type EnquiryView, filterEnquiries, listEnquiries, OPEN_STAGES, type Stage } from "@/lib/data/sales";
import { daysBetweenIso, formatDay, formatINRCompact, todayIso } from "@/lib/format";

export const metadata = { title: "Enquiries" };

const VIEWS: EnquiryView[] = ["open", "overdue", "today", "mine", "closed"];
const BOARD: Stage[] = [...OPEN_STAGES, "won", "lost"];

export default function EnquiriesPage(props: PageProps<"/sales/enquiries">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EnquiriesContent {...props} />
    </Suspense>
  );
}

async function EnquiriesContent({ searchParams }: PageProps<"/sales/enquiries">) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "enquiries.view")) return <NoAccess message={t("common.noAccess")} />;
  const [all, members] = await Promise.all([listEnquiries(session), listMembers(session)]);
  const today = todayIso(session.tenant.timezone);
  const view = VIEWS.includes(params.f as EnquiryView) ? (params.f as EnquiryView) : "open";
  const layout = params.view === "list" ? "list" : "board";
  const rows = filterEnquiries(all, view, today, session.user.id);
  const open = all.filter((e) => OPEN_STAGES.includes(e.stage));
  const initials = new Map(members.map((m) => [m.userId, m.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase()]));
  const href = (patch: Record<string, string>) => `/sales/enquiries?${new URLSearchParams({ f: view, view: layout, ...patch }).toString()}`;

  const due = (e: Enquiry) => {
    if (!e.nextFollowUpOn) return null;
    const days = daysBetweenIso(e.nextFollowUpOn, today);
    if (days > 0) return <Badge tone="danger">{t("sales.enquiries.overdueBy", { days })}</Badge>;
    if (days === 0) return <Badge tone="warning">{t("sales.enquiries.dueToday")}</Badge>;
    return <span className="font-mono text-mono-sm text-text-muted">{formatDay(e.nextFollowUpOn).slice(0, 5)}</span>;
  };

  return (
    <>
      <div className="flex flex-col gap-md lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-headline-lg">{t("sales.tabs.enquiries")}</h1>
          <p className="text-body-sm text-text-muted">
            {t("sales.enquiries.subtitle", { count: open.length, value: formatINRCompact(open.reduce((s, e) => s + (e.expectedValue ?? 0), 0)) })}
          </p>
        </div>
        <div className="flex flex-wrap gap-sm">
          <div className="inline-flex rounded-md border border-border bg-surface p-xs">
            {(["board", "list"] as const).map((l) => (
              <Link key={l} href={href({ view: l })} aria-current={layout === l ? "page" : undefined} className="rounded-sm px-sm py-xs text-label-md text-text-muted aria-[current=page]:bg-surface-subtle aria-[current=page]:text-on-surface">
                {t(`sales.enquiries.${l}`)}
              </Link>
            ))}
          </div>
          {can(session, "enquiries.create") && <ButtonLink href="/sales/enquiries/new" variant="primary" icon="add">{t("sales.enquiries.new")}</ButtonLink>}
        </div>
      </div>

      <nav aria-label={t("sales.tabs.enquiries")} className="flex gap-sm overflow-x-auto">
        {VIEWS.map((v) => (
          <Link key={v} href={href({ f: v })} aria-current={v === view ? "page" : undefined} className="whitespace-nowrap rounded-full border border-border bg-surface px-md py-xs text-label-lg text-text-muted aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-on-navy">
            {t(`sales.enquiries.views.${v}`)} ({filterEnquiries(all, v, today, session.user.id).length})
          </Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("sales.enquiries.empty")}</Card>
      ) : layout === "board" ? (
        <div className="flex gap-md overflow-x-auto pb-sm">
          {BOARD.filter((stage) => (view === "closed" ? stage === "won" || stage === "lost" : OPEN_STAGES.includes(stage))).map((stage) => {
            const cards = rows.filter((e) => e.stage === stage);
            return (
              <section key={stage} className="flex w-64 shrink-0 flex-col gap-sm rounded-card bg-surface-subtle p-sm">
                <h2 className="flex items-center justify-between text-label-lg">
                  {t(`sales.stages.${stage}`)} <span className="text-text-muted">{cards.length}</span>
                </h2>
                {cards.map((e) => (
                  <Link key={e.id} href={`/sales/enquiries/${e.id}`} className="flex flex-col gap-xs rounded-md border border-border bg-surface p-sm hover:border-kesarix-orange">
                    <span className="flex items-center justify-between gap-xs">
                      <span className="truncate text-body-sm font-medium">{e.customerName}</span>
                      {due(e)}
                    </span>
                    <span className="line-clamp-2 text-label-md text-text-muted">{e.requirement}</span>
                    <span className="flex items-center justify-between text-label-md">
                      <span className="tabular-nums">{e.expectedValue ? formatINRCompact(e.expectedValue) : "—"}</span>
                      {e.ownerId && <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy text-label-sm text-on-navy">{initials.get(e.ownerId) ?? "?"}</span>}
                    </span>
                  </Link>
                ))}
              </section>
            );
          })}
          {rows.some((e) => e.stage === "on_hold") && (
            <section className="flex w-64 shrink-0 flex-col gap-sm rounded-card bg-surface-subtle p-sm">
              <h2 className="text-label-lg">{t("sales.stages.on_hold")}</h2>
              {rows.filter((e) => e.stage === "on_hold").map((e) => (
                <Link key={e.id} href={`/sales/enquiries/${e.id}`} className="rounded-md border border-border bg-surface p-sm text-body-sm hover:border-kesarix-orange">{e.customerName}</Link>
              ))}
            </section>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left text-body-sm">
            <thead className="border-b border-border bg-surface-subtle text-label-md text-text-muted">
              <tr>
                <th className="px-md py-sm">{t("sales.enquiries.colEnquiry")}</th>
                <th className="px-md py-sm">{t("sales.enquiries.colCustomer")}</th>
                <th className="px-md py-sm">{t("sales.enquiries.colStage")}</th>
                <th className="px-md py-sm text-right">{t("sales.enquiries.colValue")}</th>
                <th className="px-md py-sm">{t("sales.enquiries.colOwner")}</th>
                <th className="px-md py-sm">{t("sales.enquiries.colNext")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((e) => (
                <tr key={e.id} className="hover:bg-surface-subtle">
                  <td className="px-md py-sm">
                    <Link href={`/sales/enquiries/${e.id}`} className="font-mono text-mono-sm hover:underline">{e.number}</Link>
                    <span className="block text-label-md text-text-muted">{e.requirement}</span>
                  </td>
                  <td className="px-md py-sm">{e.customerName}{e.isProspect && <Badge className="ml-xs" tone="info">{t("sales.enquiries.prospect").split(" (")[0]}</Badge>}</td>
                  <td className="px-md py-sm">{t(`sales.stages.${e.stage}`)}</td>
                  <td className="px-md py-sm text-right tabular-nums">{e.expectedValue ? formatINRCompact(e.expectedValue) : "—"}</td>
                  <td className="px-md py-sm">{e.ownerId ? (members.find((m) => m.userId === e.ownerId)?.name ?? "—") : "—"}</td>
                  <td className="px-md py-sm">{due(e) ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
