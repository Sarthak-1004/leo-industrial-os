import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listCustomerOptions, listItems } from "@/lib/data/sales";
import { todayIso } from "@/lib/format";
import { totalsLabels } from "../../quotations/totals-labels";
import { OrderForm } from "../order-form";

export const metadata = { title: "New order" };

export default function NewOrderPage(props: PageProps<"/sales/orders/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/sales/orders/new">) {
  const [{ t, m }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "orders.create")) return <NoAccess message={t("common.noAccess")} />;
  const [customers, items] = await Promise.all([listCustomerOptions(session), listItems(session)]);
  return (
    <>
      <h1 className="text-headline-lg">{t("sales.orders.new")}</h1>
      <OrderForm
        fromQuotation={false}
        customers={customers}
        items={items}
        initial={{ customerId: typeof params.customer === "string" ? params.customer : "", orderDate: todayIso(session.tenant.timezone), requestedDate: "", poRef: "", deliveryAddress: "", notes: "", lines: [] }}
        labels={m.sales.orders}
        quoteLabels={{ creditWarning: m.sales.quotations.creditWarning, overLimit: m.sales.quotations.overLimit, customer: m.sales.quotations.customer }}
        lineLabels={m.sales.lines}
        totalsLabels={totalsLabels(m)}
      />
    </>
  );
}
