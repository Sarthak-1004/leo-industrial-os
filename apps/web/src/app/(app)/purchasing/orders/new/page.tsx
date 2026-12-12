import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listSuppliers } from "@/lib/data/operate";
import { listItems } from "@/lib/data/sales";
import { todayIso } from "@/lib/format";
import { totalsLabels } from "../../../sales/quotations/totals-labels";
import { PoForm } from "../po-form";
import { supplierOptions } from "../supplier-options";

export const metadata = { title: "New purchase order" };

export default function NewPurchaseOrderPage(props: PageProps<"/purchasing/orders/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/purchasing/orders/new">) {
  const [{ t, m }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "purchasing.create")) return <NoAccess message={t("common.noAccess")} />;
  const [suppliers, items] = await Promise.all([listSuppliers(session), listItems(session)]);
  return (
    <>
      <h1 className="text-headline-lg">{t("purchasing.new")}</h1>
      <PoForm
        suppliers={supplierOptions(session, suppliers)}
        items={items}
        initial={{ supplierId: typeof params.supplier === "string" ? params.supplier : "", orderDate: todayIso(session.tenant.timezone), expectedDate: "", terms: "", notes: "", lines: [] }}
        labels={m.purchasing}
        lineLabels={m.sales.lines}
        totalsLabels={totalsLabels(m)}
      />
    </>
  );
}
