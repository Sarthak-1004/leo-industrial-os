import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { quoteTone } from "@/components/sales/status";
import { QuotationDocument } from "@/components/sales/quotation-document";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCustomer360 } from "@/lib/data/collections";
import { getQuotation, listCustomerOptions, listItems } from "@/lib/data/sales";
import { formatDate } from "@/lib/format";
import { lineFromDoc } from "@/lib/sales/lines";
import { QuotationBuilder } from "../quotation-builder";
import { totalsLabels } from "../totals-labels";
import { QuotationActions } from "./quotation-actions";
import { AttachmentsCard } from "@/components/attachments/attachments-card";
import { ApprovalBanner } from "@/components/approvals/approval-banner";
import { getApprovalRules, latestApproval } from "@/lib/data/admin";

export const metadata = { title: "Quotation" };

export default function QuotationPage(props: PageProps<"/sales/quotations/[id]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/sales/quotations/[id]">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "quotations.view")) return <NoAccess message={t("common.noAccess")} />;
  const q = await getQuotation(session, id);
  if (!q) notFound();
  const canCreate = can(session, "quotations.create");

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-md">
      <div className="flex flex-col gap-xs">
        <h1 className="flex flex-wrap items-center gap-sm text-headline-lg">
          <span className="font-mono">{q.number}</span>
          <Badge>{t("sales.quotations.version", { version: q.version })}</Badge>
          <Badge tone={quoteTone(q.status)}>{t(`sales.quoteStatus.${q.status}`)}</Badge>
        </h1>
        <p className="text-body-sm text-text-muted">
          <Link href={`/customers/${q.customerId}`} className="hover:underline">{q.customerName}</Link>
          {q.enquiryId && q.enquiryNumber && <> · <Link href={`/sales/enquiries/${q.enquiryId}`} className="hover:underline">{t("sales.quotations.fromEnquiry", { number: q.enquiryNumber })}</Link></>}
          {q.firstViewedAt && ` · ${t("sales.quotations.viewed", { when: formatDate(new Date(q.firstViewedAt), session.tenant.timezone) })}`}
        </p>
      </div>
      <ButtonLink href={`/sales/quotations/${q.id}/print`} icon="picture_as_pdf">{t("sales.quotations.print")}</ButtonLink>
    </div>
  );

  const versions = q.versions.length > 1 && (
    <nav aria-label={t("sales.quotations.versions")} className="flex flex-wrap items-center gap-sm text-label-md">
      {t("sales.quotations.versions")}:
      {q.versions.map((v) => (
        <Link key={v.id} href={`/sales/quotations/${v.id}`} aria-current={v.id === q.id ? "page" : undefined} className="rounded-sm border border-border px-sm py-xs aria-[current=page]:border-navy aria-[current=page]:bg-navy aria-[current=page]:text-on-navy">
          v{v.version} · {t(`sales.quoteStatus.${v.status as "sent"}`)}
        </Link>
      ))}
    </nav>
  );

  if (q.status === "draft" && canCreate) {
    const [customers, items, approval, rules] = await Promise.all([
      listCustomerOptions(session), listItems(session), latestApproval(session, "quotation", q.id), getApprovalRules(session),
    ]);
    const rulesApply = !can(session, "quotations.approve") && (rules.discountPct !== null || rules.valuePaise !== null);
    return (
      <>
        {header}
        {versions}
        <ApprovalBanner approval={approval} t={t} canWithdraw={approval?.requestedBy === session.user.id} path={`/sales/quotations/${q.id}`} showApproved />
        <QuotationBuilder
          quotationId={q.id}
          enquiryId={q.enquiryId}
          customers={customers}
          items={items}
          initial={{ customerId: q.customerId, quoteDate: q.quoteDate, validUntil: q.validUntil, terms: q.terms ?? "", notes: q.notes ?? "", lines: q.lines.map(lineFromDoc) }}
          labels={m.sales.quotations}
          lineLabels={m.sales.lines}
          totalsLabels={totalsLabels(m)}
          approvalNoteLabel={rulesApply ? t("admin.approvals.noteForApprover") : undefined}
        />
      </>
    );
  }

  const customer = session.demo ? null : await getCustomer360(session, q.customerId);
  const phone = customer?.contacts.find((c) => c.isPrimary)?.phone ?? customer?.contacts[0]?.phone ?? null;
  return (
    <>
      {header}
      {versions}
      {q.status !== "draft" && <p className="rounded-md bg-surface-subtle px-md py-sm text-label-md text-text-muted">{t("sales.quotations.readOnly")}</p>}
      {(q.evidence || q.rejectReason) && (
        <Card className="text-body-sm">{q.evidence ? `${t("sales.quotations.evidence")}: ${q.evidence}` : `${t("sales.quotations.rejectReason")}: ${q.rejectReason}`}</Card>
      )}
      <div className="grid gap-md lg:grid-cols-[1fr_320px]">
        <QuotationDocument
          t={t}
          doc={{
            number: q.number, version: q.version, status: q.status, quoteDate: q.quoteDate, validUntil: q.validUntil, terms: q.terms,
            company: { name: session.tenant.name, legalName: session.tenant.legal_name, gstin: session.tenant.gstin, address: session.tenant.address },
            customer: { name: q.customerName, gstin: customer?.customer.gstin ?? null, address: customer?.customer.billingAddress ?? null },
            lines: q.lines, totals: q.totals, taxDisplay: session.tenant.tax_display,
          }}
        />
        <QuotationActions
          id={q.id}
          status={q.status}
          isLatest={q.isLatest}
          phone={phone}
          order={q.order}
          canCreate={canCreate}
          canOrder={can(session, "orders.create")}
          labels={{ ...m.sales.quotations, copy: t("reminders.copyLink"), copied: t("reminders.copied"), whatsapp: t("customer360.whatsapp") }}
          attachmentLabels={session.demo ? null : m.attachments}
        />
      </div>
      <AttachmentsCard session={session} type="quotation" entityId={id} t={t} labels={m.attachments} />
    </>
  );
}
