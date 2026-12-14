import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AgeingBar } from "@/components/collections/ageing-bar";
import { Badge, overdueTone } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { Kpi } from "@/components/ui/kpi";
import { NoAccess } from "@/components/ui/no-access";
import { TabLinks } from "@/components/ui/tab-links";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCustomer360, listMembers } from "@/lib/data/collections";
import { getCustomerMessages } from "@/lib/data/messaging";
import { formatDate, formatDay, formatINR, formatINRCompact, todayIso } from "@/lib/format";
import { formatIndianMobile } from "@/lib/validation";
import { cancelInvoice, cancelReceipt } from "../actions";
import { CancelPromiseButton, CancelWithReason, ContactEditor, FollowUpPanel, RemoveContactButton } from "./customer-controls";
import { CancelMessageButton, EmailStatement, PauseReminders, ShareStatement } from "./messaging-controls";
import { AttachmentsCard } from "@/components/attachments/attachments-card";
import { DraftComposer } from "@/components/ai/draft-composer";
import { listCreditNotes } from "@/lib/data/credit-notes";
import { emailConfigured } from "@/lib/email/provider";
import { SharePortalLink } from "@/components/intel/share-portal-link";
import { getWritebackStatuses, type WritebackStatus } from "@/lib/data/intelligence";
import { getTallyStatus } from "@/lib/data/tally";
import { SendToTally } from "../../settings/tally/writeback/writeback-controls";
import { PaymentLinkForm } from "@/components/collections/payment-link-card";
import { ActionForm } from "@/components/ui/action-form";
import { inputClass } from "@/components/ui/field";
import { getGatewayStatus, listBranches, listPaymentLinks, listPriceLists } from "@/lib/data/admin";
import { setCustomerPriceList, setRecordBranch } from "@/lib/operate/admin-actions";

export const metadata = { title: "Customer" };

export default function CustomerPage(props: PageProps<"/customers/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <CustomerPageContent {...props} />
    </Suspense>
  );
}

const TABS = ["invoices", "timeline", "receipts", "contacts", "details", "files"] as const;
type Tab = (typeof TABS)[number];

const displayPhone = (phone: string) => (phone.length === 12 && phone.startsWith("91") ? formatIndianMobile(phone) : phone);

async function CustomerPageContent({ params, searchParams }: PageProps<"/customers/[id]">) {
  const [{ t, m }, session, { id }, query] = await Promise.all([getTranslator(), getSession(), params, searchParams]);
  if (!can(session, "customers.view")) return <NoAccess message={t("common.noAccess")} />;
  const [data, members, messages, creditNotes] = await Promise.all([
    getCustomer360(session, id),
    listMembers(session),
    can(session, "receivables.view") ? getCustomerMessages(session, id) : Promise.resolve([]),
    listCreditNotes(session, id),
  ]);
  if (!data) notFound();

  const { customer, balance, contacts, invoices, receipts, promises, activities } = data;
  // TALLY-10: Leo receipts can be queued for posting into Tally (owner/admin approve each one).
  const tally = can(session, "receipts.create") ? await getTallyStatus(session) : null;
  const writebacks = tally?.enabled ? await getWritebackStatuses(session, "receipt", receipts.filter((r) => r.source === "leo").map((r) => r.id)) : new Map<string, WritebackStatus>();
  const money = can(session, "receivables.view");
  const canEditMoney = can(session, "receivables.edit");
  const tz = session.tenant.timezone;
  const today = todayIso(tz);
  const memberName = new Map(members.map((mb) => [mb.userId, mb.name]));
  const primary = contacts.find((c) => c.isPrimary) ?? contacts[0];
  const openInvoices = invoices.filter((i) => i.status === "open" || i.status === "part_paid");
  // NOT-03 / WA-09: a statement can go by email when a contact has an address and email is set up.
  const canEmailStatement = can(session, "reminders.send") && openInvoices.length > 0 && contacts.some((c) => c.email)
    && (session.demo || emailConfigured());
  const tab: Tab = TABS.includes(query.tab as Tab) ? (query.tab as Tab) : money ? "invoices" : "contacts";
  const visibleTabs = TABS.filter((k) => money || (k !== "invoices" && k !== "receipts" && k !== "timeline"));
  const creditPercent = customer.creditLimit ? Math.round((balance.outstanding / customer.creditLimit) * 100) : null;

  const tabLabel = (k: Tab) =>
    k === "invoices" ? t("customer360.tabs.invoices", { count: openInvoices.length })
    : k === "receipts" ? t("customer360.tabs.receipts", { count: receipts.length })
    : k === "contacts" ? t("customer360.tabs.contacts", { count: contacts.length })
    : k === "files" ? t("attachments.tab")
    : t(`customer360.tabs.${k}`);

  return (
    <>
      {/* Header */}
      <div className="flex flex-col gap-md lg:flex-row lg:items-start lg:justify-between">
        <div className="flex flex-col gap-xs">
          <div className="flex flex-wrap items-center gap-sm">
            <h1 className="text-headline-lg">{customer.city ? `${customer.name}, ${customer.city}` : customer.name}</h1>
            {data.msmeEnabled && <Badge tone="brand">{t("customer360.msmeBadge")}</Badge>}
            {customer.archived && <Badge>{t("customers.archived")}</Badge>}
            {data.remindersPaused && <Badge tone="warning">{t("reminders.pausedBadge")}</Badge>}
          </div>
          <p className="flex flex-wrap items-center gap-x-sm gap-y-xs text-body-sm text-text-muted">
            {customer.gstin && <span className="font-mono text-mono-sm">GSTIN: {customer.gstin}</span>}
            {primary && (
              <span>
                · {[primary.name, primary.designation && `(${primary.designation})`].filter(Boolean).join(" ")}
                {primary.phone && ` · ${displayPhone(primary.phone)}`}
              </span>
            )}
            {customer.billingAddress && <span>· {customer.billingAddress}</span>}
          </p>
          {customer.nextActionOn && (
            <p className={`text-label-md ${customer.nextActionOn < today ? "text-danger-text" : "text-text-muted"}`}>
              {t("customer360.nextAction", { date: formatDay(customer.nextActionOn) })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-sm">
          {primary?.phone && (
            <ButtonLink href={`tel:+${primary.phone}`} icon="call">{t("customer360.call")}</ButtonLink>
          )}
          {primary?.phone && primary.whatsappOptIn && (
            <ButtonLink href={`https://wa.me/${primary.phone}`} target="_blank" rel="noopener noreferrer" icon="chat">
              {t("customer360.whatsapp")}
            </ButtonLink>
          )}
          {can(session, "customers.edit") && (
            <ButtonLink href={`/customers/${customer.id}/edit`} icon="edit">{t("customer360.edit")}</ButtonLink>
          )}
          {canEditMoney && (
            <ButtonLink href={`/customers/${customer.id}/invoices/new`} icon="note_add">{t("customer360.addInvoice")}</ButtonLink>
          )}
          {money && (
            <ShareStatement
              customerId={customer.id}
              phone={primary?.phone ?? null}
              labels={{ share: t("reminders.shareStatement"), info: t("reminders.statementLink"), copy: t("reminders.copyLink"), copied: t("reminders.copied"), whatsapp: t("customer360.whatsapp") }}
            />
          )}
          {canEmailStatement && (
            <EmailStatement customerId={customer.id} label={t("emailing.emailStatement")} />
          )}
          {money && balance.outstanding > 0 && (
            <DraftComposer kind="payment_reminder" id={customer.id} label={t("drafts.titlePayment")} labels={m.drafts} />
          )}
          {money && (
            <SharePortalLink
              customerId={customer.id}
              labels={{ share: t("portal.share"), info: t("portal.shareInfo"), copy: t("reminders.copyLink"), copied: t("reminders.copied"), whatsapp: t("customer360.whatsapp") }}
            />
          )}
          {can(session, "quotations.create") && !customer.archived && (
            <ButtonLink href={`/sales/quotations/new?customer=${customer.id}`} icon="request_quote">{t("sales.quotations.new")}</ButtonLink>
          )}
          {can(session, "reminders.send") && openInvoices.length > 0 && (
            <ButtonLink href={`/customers/${customer.id}/remind`} icon="chat">{t("reminders.sendReminder")}</ButtonLink>
          )}
          {can(session, "receipts.create") && (
            <ButtonLink href={`/customers/${customer.id}/payment`} variant="primary" icon="payments">{t("customer360.recordPayment")}</ButtonLink>
          )}
        </div>
      </div>

      {money && (
        <>
          <section className="grid grid-cols-1 gap-md sm:grid-cols-3">
            <Kpi
              label={t("customer360.totalOutstanding")}
              value={formatINR(balance.outstanding)}
              footer={t("customer360.openInvoices", { count: balance.openInvoices })}
            />
            <Kpi
              label={t("customer360.overdueAmount")}
              value={formatINR(balance.overdue)}
              valueClass={balance.overdue > 0 ? "text-danger" : ""}
              footer={[
                balance.oldestDays > 0 ? t("customer360.oldest", { days: balance.oldestDays }) : null,
                balance.nextMsmeDeadline ? t("customer360.msmeDue", { date: formatDay(balance.nextMsmeDeadline) }) : null,
              ].filter(Boolean).join(" · ") || " "}
            />
            <Kpi
              label={t("customer360.creditUsage")}
              value={creditPercent === null ? "—" : t("customer360.creditUsed", { percent: creditPercent })}
              valueClass={creditPercent !== null && creditPercent > 100 ? "text-danger" : ""}
              footer={
                customer.creditLimit
                  ? t("customer360.creditOf", { used: formatINRCompact(balance.outstanding), limit: formatINRCompact(customer.creditLimit) })
                  : t("customer360.noCreditLimit")
              }
            />
          </section>
          <Card className="flex flex-col gap-sm">
            <h2 className="text-title-md">{t("customer360.ageingTitle")}</h2>
            <AgeingBar ageing={balance.ageing} notDueLabel={t("today.notDue")} />
          </Card>
        </>
      )}

      <TabLinks
        ariaLabel={customer.name}
        active={tab}
        tabs={visibleTabs.map((k) => ({ key: k, label: tabLabel(k), href: `/customers/${customer.id}?tab=${k}` }))}
      />

      {tab === "invoices" && (
        <InvoicesTab>
          {openInvoices.length === 0 ? (
            <Card className="py-lg text-center text-body-sm text-text-muted">{t("customer360.invoices.none")}</Card>
          ) : (
            <div className="overflow-x-auto rounded-card border border-border bg-surface">
              <table className="w-full border-collapse text-left">
                <thead className="border-b border-border bg-surface-subtle">
                  <tr className="text-label-md text-text-muted">
                    <th className="px-md py-sm">{t("customer360.invoices.colInvoice")}</th>
                    <th className="px-md py-sm">{t("customer360.invoices.colInvoiceDate")}</th>
                    <th className="px-md py-sm">{t("customer360.invoices.colDue")}</th>
                    {data.msmeEnabled && <th className="px-md py-sm">{t("customer360.invoices.colMsme")}</th>}
                    <th className="px-md py-sm text-right">{t("customer360.invoices.colAmount")}</th>
                    <th className="px-md py-sm text-right">{t("customer360.invoices.colPaid")}</th>
                    <th className="px-md py-sm text-right">{t("customer360.invoices.colBalance")}</th>
                    <th className="px-md py-sm">{t("customer360.invoices.colAgeing")}</th>
                    {canEditMoney && <th className="px-md py-sm" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {openInvoices.map((i) => (
                    <tr key={i.id} className="align-top">
                      <td className="px-md py-sm font-mono text-mono-sm">
                        {i.invoiceRef}
                        <span className="block font-sans text-label-sm text-text-muted" title={i.source === "manual" ? t("customer360.invoices.manualNote") : undefined}>{t(`customer360.details.sources.${i.source}`)}</span>
                      </td>
                      <td className="px-md py-sm font-mono text-mono-sm">{formatDay(i.invoiceDate)}</td>
                      <td className="px-md py-sm font-mono text-mono-sm">{formatDay(i.dueDate)}</td>
                      {data.msmeEnabled && (
                        <td className={`px-md py-sm font-mono text-mono-sm ${i.msmeDeadline && i.msmeDeadline <= today ? "text-danger-text" : ""}`}>
                          {i.msmeDeadline ? formatDay(i.msmeDeadline) : "—"}
                        </td>
                      )}
                      <td className="px-md py-sm text-right text-body-sm tabular-nums">{formatINR(i.amount)}</td>
                      <td className="px-md py-sm text-right text-body-sm tabular-nums">
                        {formatINR(i.paid)}
                        {i.provisional > 0 && <span className="block text-label-sm text-warning-text">{t("customer360.invoices.provisional", { amount: formatINR(i.provisional) })}</span>}
                      </td>
                      <td className="px-md py-sm text-right text-body-sm font-semibold tabular-nums">{formatINR(i.balance)}</td>
                      <td className="px-md py-sm">
                        {i.daysOverdue > 0 ? <Badge tone={overdueTone(i.daysOverdue)}>{i.daysOverdue}d</Badge> : <Badge tone="info">{t("customer360.invoices.notDue")}</Badge>}
                      </td>
                      {canEditMoney && (
                        <td className="px-md py-sm">
                          {i.source !== "tally" && i.paid === 0 && (
                            <CancelWithReason
                              action={cancelInvoice}
                              hidden={{ invoiceId: i.id, customerId: customer.id }}
                              label={t("customer360.invoices.cancel")}
                              reasonLabel={t("customer360.invoices.cancelReason")}
                            />
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </InvoicesTab>
      )}

      {tab === "timeline" && (
        <section className="flex flex-col gap-md">
          {canEditMoney && (
            <FollowUpPanel customerId={customer.id} today={today} defaultAmount={balance.overdue > 0 ? String(balance.overdue / 100) : ""} labels={m.followUp} />
          )}
          <Timeline
            items={[
              ...activities.map((a) => ({
                at: a.occurredAt,
                icon: a.kind === "promise" ? "event_available" : a.kind === "call" ? "call" : a.kind === "visit" ? "storefront" : a.kind === "whatsapp" ? "chat" : a.kind === "email" ? "mail" : "notes",
                title: [t(`followUp.kinds.${a.kind}`), a.outcome && t(`followUp.outcomes.${a.outcome}`)].filter(Boolean).join(" · "),
                body: a.note,
                meta: [a.actorId && memberName.get(a.actorId) ? t("customer360.timeline.by", { name: memberName.get(a.actorId)! }) : null,
                       a.nextActionOn ? t("customer360.timeline.nextAction", { date: formatDay(a.nextActionOn) }) : null].filter(Boolean).join(" · "),
              })),
              ...promises.map((p) => ({
                at: p.createdAt,
                icon: "handshake",
                title: t("customer360.timeline.promise", { amount: formatINR(p.amount), date: formatDay(p.promisedOn) }),
                body: p.note,
                meta: "",
                badge: <Badge tone={p.status === "kept" ? "success" : p.status === "broken" ? "danger" : p.status === "open" ? "info" : "neutral"}>{t(`customer360.timeline.promiseStatus.${p.status}`)}</Badge>,
                action: (p.status === "open" || p.status === "broken") && canEditMoney ? (
                  <CancelPromiseButton customerId={customer.id} promiseId={p.id} label={t("customer360.timeline.cancelPromise")} />
                ) : null,
              })),
              ...receipts.map((r) => ({
                at: r.createdAt,
                icon: r.status === "provisional" ? "hourglass_top" : "payments",
                title: t("customer360.timeline.receipt", { amount: formatINR(r.amount), mode: t(`payment.modes.${r.mode}`) }),
                body: r.reference,
                meta: formatDay(r.receivedOn),
                badge: r.status !== "confirmed" ? <Badge tone={r.status === "cancelled" ? "neutral" : "warning"}>{t(`customer360.receipts.status.${r.status}`)}</Badge> : null,
              })),
              ...messages.map((msg) => ({
                at: msg.createdAt,
                icon: msg.direction === "in" ? "mark_chat_read" : "chat",
                title: msg.channel === "email"
                  ? t("emailing.viaEmail", { kind: t(`messages.kinds.${msg.kind as "reminder"}`) })
                  : t(`messages.kinds.${msg.kind as "reminder"}`),
                body: msg.direction === "in" ? msg.text : msg.status === "blocked" && msg.blockReason
                  ? `${t("reminders.blockedTitle")}: ${t(`reminders.blocked.${msg.blockReason as "no_consent"}`)}`
                  : msg.error,
                meta: [msg.toEmail ? t("emailing.to", { email: msg.toEmail }) : null,
                       msg.toPhone && msg.direction === "out" ? t("messages.to", { phone: displayPhone(msg.toPhone) }) : null,
                       msg.createdBy && memberName.get(msg.createdBy) ? t("customer360.timeline.by", { name: memberName.get(msg.createdBy)! }) : null].filter(Boolean).join(" · "),
                badge: (
                  <Badge tone={msg.status === "read" || msg.status === "delivered" ? "success" : msg.status === "failed" || msg.status === "blocked" ? "danger" : msg.status === "received" ? "info" : "neutral"}>
                    {t(`messages.status.${msg.status}`)}
                  </Badge>
                ),
                action: msg.status === "queued" && can(session, "reminders.send") ? (
                  <CancelMessageButton customerId={customer.id} messageId={msg.id} label={t("messages.cancel")} />
                ) : (msg.status === "failed" || msg.status === "blocked") && msg.channel !== "email" && msg.direction === "out"
                    && (msg.kind === "reminder" || msg.kind === "statement") && canEmailStatement ? (
                  // WA-09: WhatsApp did not get through; the same statement can go by email instead.
                  <EmailStatement customerId={customer.id} label={t("emailing.sendInstead")} />
                ) : null,
              })),
              ...creditNotes.map((n) => ({
                at: `${n.noteDate}T00:00:00.000Z`,
                icon: "request_page",
                title: t("creditNotes.title", { number: n.number ?? "", amount: formatINR(n.amount) }),
                body: n.narration,
                meta: t("creditNotes.fromTally"),
                badge: n.cancelled ? <Badge tone="neutral">{t("creditNotes.cancelled")}</Badge> : null,
              })),
              ...invoices.map((i) => ({
                at: `${i.invoiceDate}T00:00:00.000Z`,
                icon: "receipt_long",
                title: t("customer360.timeline.invoice", { ref: i.invoiceRef, amount: formatINR(i.amount) }),
                body: null,
                meta: t("payment.due", { date: formatDay(i.dueDate) }),
              })),
            ]}
            empty={t("customer360.timeline.empty")}
            tz={tz}
          />
        </section>
      )}

      {tab === "receipts" && (
        receipts.length === 0 ? (
          <Card className="py-lg text-center text-body-sm text-text-muted">{t("customer360.receipts.none")}</Card>
        ) : (
          <div className="overflow-x-auto rounded-card border border-border bg-surface">
            <table className="w-full border-collapse text-left">
              <thead className="border-b border-border bg-surface-subtle">
                <tr className="text-label-md text-text-muted">
                  <th className="px-md py-sm">{t("customer360.receipts.colDate")}</th>
                  <th className="px-md py-sm">{t("customer360.receipts.colMode")}</th>
                  <th className="px-md py-sm">{t("customer360.receipts.colReference")}</th>
                  <th className="px-md py-sm text-right">{t("customer360.receipts.colAmount")}</th>
                  <th className="px-md py-sm text-right">{t("customer360.receipts.colAllocated")}</th>
                  <th className="px-md py-sm">{t("customer360.receipts.colStatus")}</th>
                  <th className="px-md py-sm" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {receipts.map((r) => (
                  <tr key={r.id} className={`align-top ${r.status === "cancelled" ? "text-text-muted line-through" : ""}`}>
                    <td className="px-md py-sm font-mono text-mono-sm">{formatDay(r.receivedOn)}</td>
                    <td className="px-md py-sm text-body-sm">{t(`payment.modes.${r.mode}`)}</td>
                    <td className="px-md py-sm font-mono text-mono-sm">{r.reference ?? "—"}</td>
                    <td className="px-md py-sm text-right text-body-sm tabular-nums">{formatINR(r.amount)}</td>
                    <td className="px-md py-sm text-right text-body-sm tabular-nums">
                      {formatINR(r.allocated)}
                      {r.source === "leo" && r.unallocated > 0 && r.status !== "cancelled" && (
                        <span className="block text-label-sm text-warning-text no-underline">
                          {t("customer360.receipts.onAccount", { amount: formatINR(r.unallocated) })}
                        </span>
                      )}
                    </td>
                    <td className="px-md py-sm">
                      <Badge tone={r.status === "confirmed" ? "success" : r.status === "provisional" ? "warning" : "neutral"}>
                        {t(`customer360.receipts.status.${r.status}`)}
                      </Badge>
                      {r.source === "tally" && <span className="mt-xs block text-label-sm text-text-muted">{t("customer360.receipts.fromTally")}</span>}
                    </td>
                    <td className="flex flex-col items-start gap-xs px-md py-sm no-underline">
                      {r.source === "leo" && r.status !== "cancelled" && r.unallocated > 0 && openInvoices.length > 0 && can(session, "receipts.create") && (
                        <Link href={`/customers/${customer.id}/payment?receipt=${r.id}`} className="text-label-md text-info hover:underline">
                          {t("payment.allocateTitle")}
                        </Link>
                      )}
                      {r.source === "leo" && r.status !== "cancelled" && !r.matched && tally?.enabled && (
                        writebacks.get(r.id)
                          ? <Badge tone="info">{t(`writeback.status.${writebacks.get(r.id)!}`)}</Badge>
                          : <SendToTally kind="receipt" sourceId={r.id} back={`/customers/${customer.id}`} labels={m.writeback} />
                      )}
                      {r.source === "leo" && r.status !== "cancelled" && canEditMoney && (
                        <CancelWithReason
                          action={cancelReceipt}
                          hidden={{ receiptId: r.id, customerId: customer.id }}
                          label={t("customer360.receipts.cancel")}
                          reasonLabel={t("customer360.receipts.cancelReason")}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === "contacts" && (
        <section className="flex flex-col gap-md">
          {contacts.length === 0 && <Card className="py-lg text-center text-body-sm text-text-muted">{t("customer360.contacts.none")}</Card>}
          <ul className="flex flex-col gap-sm">
            {contacts.map((c) => (
              <li key={c.id}>
                <Card className="flex flex-col gap-sm">
                  <div className="flex flex-wrap items-start justify-between gap-sm">
                    <div>
                      <p className="flex items-center gap-sm text-body-md font-medium">
                        {c.name ?? "—"} {c.designation && <span className="text-text-muted">({c.designation})</span>}
                        {c.isPrimary && <Badge tone="brand">{t("customer360.contacts.primary")}</Badge>}
                      </p>
                      <p className="font-mono text-mono-sm text-text-muted">
                        {[c.phone && displayPhone(c.phone), c.email].filter(Boolean).join(" · ")}
                      </p>
                      <p className="mt-xs">
                        {c.whatsappOptIn ? (
                          <Badge tone="success">{t("customer360.contacts.optedIn")}</Badge>
                        ) : c.optedOutAt ? (
                          <Badge tone="danger">{t("customer360.contacts.optedOut", { date: formatDate(new Date(c.optedOutAt), tz) })}</Badge>
                        ) : (
                          <Badge>{t("customer360.contacts.noConsent")}</Badge>
                        )}
                      </p>
                    </div>
                    {can(session, "customers.edit") && (
                      <RemoveContactButton customerId={customer.id} contactId={c.id} label={t("customer360.contacts.remove")} />
                    )}
                  </div>
                  {can(session, "customers.edit") && (
                    <ContactEditor customerId={customer.id} contact={c} labels={contactLabels(m, t("common.optional"), t("common.cancel"))} />
                  )}
                </Card>
              </li>
            ))}
          </ul>
          {can(session, "customers.edit") && (
            <div className="flex flex-wrap items-center gap-sm">
              <ContactEditor customerId={customer.id} labels={contactLabels(m, t("common.optional"), t("common.cancel"))} />
              <PauseReminders customerId={customer.id} paused={data.remindersPaused} labels={{ pause: t("reminders.pause"), resume: t("reminders.resume") }} />
            </div>
          )}
        </section>
      )}

      {tab === "files" && (
        <AttachmentsCard session={session} type="customer" entityId={customer.id} t={t} labels={m.attachments} />
      )}

      {tab === "details" && <AccessCard customerId={customer.id} branchId={customer.branchId ?? null} priceListId={customer.priceListId ?? null} />}

      {tab === "invoices" && money && can(session, "reminders.send") && openInvoices.length > 0 && !session.demo && (
        <PaymentLinksCard customerId={customer.id} outstanding={balance.outstanding} phone={contacts.find((c) => c.isPrimary)?.phone ?? contacts[0]?.phone ?? null} />
      )}

      {tab === "details" && (
        <Card>
          <dl className="grid gap-md text-body-sm md:grid-cols-2">
            <Detail label={t("customers.form.code")} value={customer.code} />
            <Detail label="GSTIN" value={customer.gstin} mono />
            <Detail label={t("customer360.details.state")} value={customer.stateCode} mono />
            <Detail label={t("customers.form.city")} value={customer.city} />
            <Detail label={t("customers.form.billingAddress")} value={customer.billingAddress} />
            <Detail label={t("customers.form.shippingAddress")} value={customer.shippingAddress} />
            <Detail label={t("customers.form.paymentTerms")} value={String(customer.paymentTermsDays)} />
            <Detail label={t("customers.form.creditLimit")} value={customer.creditLimit === null ? null : formatINR(customer.creditLimit)} />
            <Detail label={t("customers.form.msmeDays")} value={customer.msmeAgreementDays === null ? null : String(customer.msmeAgreementDays)} />
            <Detail label={t("customers.form.collector")} value={customer.collectorId ? (memberName.get(customer.collectorId) ?? null) : null} />
            <Detail label={t("customers.form.language")} value={{ en: "English", gu: "ગુજરાતી", hi: "हिंदी" }[customer.preferredLocale]} />
            <Detail label={t("customer360.details.source")} value={t(`customer360.details.sources.${customer.source}`)} />
            <Detail label={t("customers.form.notes")} value={customer.notes} wide />
          </dl>
        </Card>
      )}
    </>
  );
}

function InvoicesTab({ children }: { children: ReactNode }) {
  return <section className="flex flex-col gap-sm">{children}</section>;
}

function contactLabels(m: Awaited<ReturnType<typeof getTranslator>>["m"], optional: string, cancel: string) {
  return {
    ...m.customer360.contacts,
    contactName: m.customers.form.contactName,
    designation: m.customers.form.designation,
    phone: m.customers.form.phone,
    email: m.customers.form.email,
    whatsappOptIn: m.customers.form.whatsappOptIn,
    optional,
    cancel,
  };
}

function Detail({ label, value, mono = false, wide = false }: { label: string; value: string | null; mono?: boolean; wide?: boolean }) {
  return (
    <div className={wide ? "md:col-span-2" : ""}>
      <dt className="text-label-md text-text-muted">{label}</dt>
      <dd className={`whitespace-pre-line ${mono ? "font-mono text-mono-sm" : ""}`}>{value || "—"}</dd>
    </div>
  );
}

type TimelineItem = { at: string; icon: string; title: string; body: string | null; meta: string; badge?: ReactNode; action?: ReactNode };

function Timeline({ items, empty, tz }: { items: TimelineItem[]; empty: string; tz: string }) {
  const sorted = [...items].sort((a, b) => b.at.localeCompare(a.at));
  if (sorted.length === 0) return <Card className="py-lg text-center text-body-sm text-text-muted">{empty}</Card>;
  return (
    <Card>
      <ol className="flex flex-col">
        {sorted.map((item, index) => (
          <li key={`${item.at}-${index}`} className="flex gap-md border-b border-border py-sm last:border-0">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-subtle text-text-muted">
              <Icon name={item.icon} className="text-[18px]" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-sm text-body-sm font-medium">
                {item.title} {item.badge}
              </p>
              {item.body && <p className="text-body-sm text-text-muted">{item.body}</p>}
              <p className="text-label-md text-text-muted">
                {formatDate(new Date(item.at), tz)}
                {item.meta && ` · ${item.meta}`}
              </p>
            </div>
            {item.action}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** PLAT-08 / QUO-12: which branch the customer belongs to, and their price list. */
async function AccessCard({ customerId, branchId, priceListId }: { customerId: string; branchId: string | null; priceListId: string | null }) {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "customers.edit")) return null;
  const [branches, lists] = await Promise.all([listBranches(session), can(session, "quotations.view") ? listPriceLists(session) : Promise.resolve([])]);
  if (branches.length === 0 && lists.length === 0) return null;
  return (
    <Card className="flex flex-wrap gap-lg">
      {branches.length > 0 && (
        <ActionForm action={setRecordBranch} hidden={{ type: "customer", id: customerId, path: `/customers/${customerId}` }} submit={t("admin.branches.move")} variant="secondary" className="flex flex-wrap items-end gap-sm">
          <label className="flex flex-col gap-xs">
            <span className="text-label-md text-text-muted">{t("admin.branches.label")}</span>
            <select name="branchId" defaultValue={branchId ?? ""} className={`${inputClass} w-auto`}>
              <option value="">{t("admin.branches.companyWide")}</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        </ActionForm>
      )}
      {lists.length > 0 && (
        <ActionForm action={setCustomerPriceList} hidden={{ customerId }} submit={t("admin.save")} variant="secondary" className="flex flex-wrap items-end gap-sm">
          <label className="flex flex-col gap-xs">
            <span className="text-label-md text-text-muted">{t("admin.priceLists.label")}</span>
            <select name="listId" defaultValue={priceListId ?? ""} className={`${inputClass} w-auto`}>
              <option value="">{t("admin.priceLists.none")}</option>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
        </ActionForm>
      )}
    </Card>
  );
}

/** COL-11: payment links for this customer, when the company has connected Razorpay. */
async function PaymentLinksCard({ customerId, outstanding, phone }: { customerId: string; outstanding: number; phone: string | null }) {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const gateway = await getGatewayStatus(session);
  if (!gateway.configured || !gateway.enabled) return null;
  const links = await listPaymentLinks(session, customerId);
  return (
    <Card className="flex flex-col gap-sm">
      <h2 className="text-title-md">{t("admin.payments.linkTitle")}</h2>
      <PaymentLinkForm
        customerId={customerId}
        defaultRupees={(outstanding / 100).toFixed(2)}
        phone={phone}
        labels={{
          amount: t("admin.payments.amount"), description: t("admin.payments.description"), create: t("admin.payments.create"),
          created: t("admin.payments.created"), copy: t("reminders.copyLink"), copied: t("reminders.copied"), whatsapp: t("customer360.whatsapp"),
        }}
      />
      {links.length > 0 && (
        <ul className="flex flex-col divide-y divide-border text-body-sm">
          {links.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-sm py-xs">
              <span className="tabular-nums">{formatINR(l.amountPaise)}</span>
              <a href={l.shortUrl} target="_blank" rel="noopener noreferrer" className="font-mono text-mono-sm text-info hover:underline">{l.shortUrl}</a>
              <Badge tone={l.status === "paid" ? "success" : "neutral"}>{t(`admin.payments.linkStatus.${l.status as "paid"}`)}</Badge>
              <span className="text-label-md text-text-muted">{formatDate(new Date(l.paidAt ?? l.createdAt), session.tenant.timezone)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
