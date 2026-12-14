import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PurchaseOrderDocument } from "@/components/purchasing/po-document";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { PrintButton } from "@/components/ui/print-button";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getPurchaseOrder, getSupplier } from "@/lib/data/operate";

export const metadata = { title: "Purchase order" };

export default function PrintPurchaseOrderPage(props: PageProps<"/purchasing/orders/[id]/print">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/purchasing/orders/[id]/print">) {
  const [{ t }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "purchasing.view")) return <NoAccess message={t("common.noAccess")} />;
  const po = await getPurchaseOrder(session, id);
  if (!po) notFound();
  const supplier = await getSupplier(session, po.supplierId);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-md">
      <div className="flex justify-end print:hidden"><PrintButton label={t("purchasing.print")} /></div>
      <PurchaseOrderDocument
        t={t}
        doc={{
          number: po.number, status: po.status, orderDate: po.orderDate, expectedDate: po.expectedDate, terms: po.terms,
          company: { name: session.tenant.name, legalName: session.tenant.legal_name, gstin: session.tenant.gstin, address: session.tenant.address },
          supplier: { name: po.supplierName, gstin: supplier?.gstin ?? null, address: supplier?.address ?? null },
          lines: po.lines, totals: po.totals, taxDisplay: session.tenant.tax_display,
        }}
      />
    </div>
  );
}
