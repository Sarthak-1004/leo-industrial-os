import { notFound } from "next/navigation";
import { Suspense } from "react";
import { QuotationDocument } from "@/components/sales/quotation-document";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { PrintButton } from "@/components/ui/print-button";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCustomer360 } from "@/lib/data/collections";
import { getQuotation } from "@/lib/data/sales";

export const metadata = { title: "Quotation" };

export default function PrintQuotationPage(props: PageProps<"/sales/quotations/[id]/print">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/sales/quotations/[id]/print">) {
  const [{ t }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "quotations.view")) return <NoAccess message={t("common.noAccess")} />;
  const q = await getQuotation(session, id);
  if (!q) notFound();
  const customer = session.demo ? null : await getCustomer360(session, q.customerId);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-md">
      <div className="flex justify-end print:hidden"><PrintButton label={t("sales.quotations.print")} /></div>
      <QuotationDocument
        t={t}
        doc={{
          number: q.number, version: q.version, status: q.status, quoteDate: q.quoteDate, validUntil: q.validUntil, terms: q.terms,
          company: { name: session.tenant.name, legalName: session.tenant.legal_name, gstin: session.tenant.gstin, address: session.tenant.address },
          customer: { name: q.customerName, gstin: customer?.customer.gstin ?? null, address: customer?.customer.billingAddress ?? null },
          lines: q.lines, totals: q.totals, taxDisplay: session.tenant.tax_display,
        }}
      />
    </div>
  );
}
