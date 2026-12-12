import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listSuppliers } from "@/lib/data/operate";
import { listItems } from "@/lib/data/sales";
import { todayIso } from "@/lib/format";
import { toRupees } from "@/lib/sales/lines";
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
  // Prefill from a reorder suggestion (INV-12): item, suggested quantity and last purchase rate.
  const item = typeof params.item === "string" ? items.find((i) => i.id === params.item) : undefined;
  const qty = Number(params.qty);
  const rate = Number(params.rate);
  const lines = item && qty > 0
    ? [{ itemId: item.id, description: item.name, hsn: item.hsn, qty: String(qty), unit: item.unit, rate: rate > 0 ? toRupees(rate) : "", discount: "0", gst: String(item.gstRate) }]
    : [];
  return (
    <>
      <h1 className="text-headline-lg">{t("purchasing.new")}</h1>
      <PoForm
        suppliers={supplierOptions(session, suppliers)}
        items={items}
        initial={{ supplierId: typeof params.supplier === "string" ? params.supplier : "", orderDate: todayIso(session.tenant.timezone), expectedDate: "", terms: "", notes: "", lines }}
        labels={m.purchasing}
        lineLabels={m.sales.lines}
        totalsLabels={totalsLabels(m)}
      />
    </>
  );
}
