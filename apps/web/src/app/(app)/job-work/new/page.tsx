import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listBatchStock, listItemOptions, listLocations, listSuppliers } from "@/lib/data/operate";
import { todayIso } from "@/lib/format";
import { ChallanForm } from "../challan-form";

export const metadata = { title: "New job-work challan" };

export default function NewChallanPage(props: PageProps<"/job-work/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/job-work/new">) {
  const [{ t, m }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "inventory.move")) return <NoAccess message={t("common.noAccess")} />;
  const [suppliers, godowns, items, batches] = await Promise.all([listSuppliers(session), listLocations(session), listItemOptions(session), listBatchStock(session)]);
  return (
    <>
      <h1 className="text-headline-lg">{t("jobWork.new")}</h1>
      <ChallanForm
        workers={suppliers.filter((s) => s.isJobWorker).map((s) => ({ id: s.id, name: s.name }))}
        godowns={godowns}
        items={items}
        batches={batches.filter((b) => b.batchId && b.locationKind === "godown").map((b) => ({ itemId: b.itemId, locationId: b.locationId, batchId: b.batchId!, batchNo: b.batchNo ?? "", expiryDate: b.expiryDate, onHand: b.onHand, isExpired: b.isExpired }))}
        initial={{ supplierId: typeof params.supplier === "string" ? params.supplier : "" }}
        today={todayIso(session.tenant.timezone)}
        labels={m.jobWork}
        lineLabels={{ item: m.sales.lines.item, qty: m.sales.lines.qty, unit: m.sales.lines.unit, remove: m.sales.lines.remove, add: m.sales.lines.add, batch: m.batches.batch, fefo: m.batches.fefo }}
      />
    </>
  );
}
