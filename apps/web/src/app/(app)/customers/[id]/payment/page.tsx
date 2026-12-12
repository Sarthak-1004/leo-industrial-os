import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { notFound } from "next/navigation";
import { NoAccess } from "@/components/ui/no-access";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCustomer360 } from "@/lib/data/collections";
import { formatINR, todayIso } from "@/lib/format";
import { PaymentForm } from "./payment-form";

export const metadata = { title: "Record payment" };

export default function PaymentPage(props: PageProps<"/customers/[id]/payment">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <PaymentPageContent {...props} />
    </Suspense>
  );
}

async function PaymentPageContent({ params, searchParams }: PageProps<"/customers/[id]/payment">) {
  const [{ t, m }, session, { id }, query] = await Promise.all([getTranslator(), getSession(), params, searchParams]);
  if (!can(session, "receipts.create")) return <NoAccess message={t("common.noAccess")} />;
  const data = await getCustomer360(session, id);
  if (!data) notFound();

  const receipt = typeof query.receipt === "string" ? data.receipts.find((r) => r.id === query.receipt && r.unallocated > 0 && r.status !== "cancelled") : undefined;
  const invoices = data.invoices
    .filter((i) => i.status === "open" || i.status === "part_paid")
    .map((i) => ({ id: i.id, invoiceRef: i.invoiceRef, dueDate: i.dueDate, balance: i.balance }));

  return (
    <>
      <div>
        <h1 className="text-headline-lg">{receipt ? m.payment.allocateTitle : t("payment.title")}</h1>
        <p className="text-body-sm text-text-muted">
          {t("payment.subtitle", { customer: data.customer.name })}
          {receipt && ` · ${t("customer360.receipts.onAccount", { amount: formatINR(receipt.unallocated) })}`}
        </p>
      </div>
      <PaymentForm
        customerId={data.customer.id}
        invoices={invoices}
        today={todayIso(session.tenant.timezone)}
        tallyEnabled={data.tallyEnabled}
        receipt={receipt ? { id: receipt.id, unallocated: receipt.unallocated } : undefined}
        labels={m.payment}
        errors={m.forms.errors}
      />
    </>
  );
}
