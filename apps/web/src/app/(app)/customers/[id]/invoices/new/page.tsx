import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { notFound } from "next/navigation";
import { NoAccess } from "@/components/ui/no-access";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCustomer360 } from "@/lib/data/collections";
import { todayIso } from "@/lib/format";
import { InvoiceForm } from "./invoice-form";

export const metadata = { title: "Add invoice" };

export default function NewInvoicePage(props: PageProps<"/customers/[id]/invoices/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewInvoicePageContent {...props} />
    </Suspense>
  );
}

async function NewInvoicePageContent({ params }: PageProps<"/customers/[id]/invoices/new">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "receivables.edit")) return <NoAccess message={t("common.noAccess")} />;
  const data = await getCustomer360(session, id);
  if (!data) notFound();
  return (
    <>
      <div>
        <h1 className="text-headline-lg">
          {t("invoiceForm.title")} · {data.customer.name}
        </h1>
        <p className="max-w-2xl text-body-sm text-text-muted">{t("invoiceForm.subtitle")}</p>
      </div>
      <InvoiceForm
        customerId={data.customer.id}
        today={todayIso(session.tenant.timezone)}
        paymentTermsDays={data.customer.paymentTermsDays}
        labels={m.invoiceForm}
        optional={t("common.optional")}
      />
    </>
  );
}
