import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listItems } from "@/lib/data/sales";
import { getDocumentSettings } from "@/lib/data/settings";
import { formatINR } from "@/lib/format";
import { PACK_DEFINITIONS, suggestedUnits } from "@/lib/packs";
import { ItemForm } from "./item-form";

export const metadata = { title: "Items" };

export default function ItemsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  // Sales staff and store staff both maintain the item master (save_item allows either).
  if (!can(session, "quotations.create") && !can(session, "inventory.move")) return <NoAccess message={t("common.noAccess")} />;
  const [items, { units: companyUnits }] = await Promise.all([listItems(session), getDocumentSettings(session)]);
  const units = suggestedUnits(companyUnits, session.tenant.vertical_pack);
  const categories = PACK_DEFINITIONS[session.tenant.vertical_pack].categories;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-md">
        <h1 className="text-headline-lg">{t("sales.tabs.items")}</h1>
      </div>
      <ItemForm labels={{ ...m.sales.items, category: t("inventory.category"), minStock: t("inventory.minStock", { unit: "" }).replace(" ()", "") }} cancel={t("common.cancel")} units={units} categories={categories} />
      {items.length === 0 ? (
        <Card className="py-xl text-center text-body-sm text-text-muted">{t("sales.items.empty")}</Card>
      ) : (
        <ul className="flex flex-col gap-sm">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-md rounded-card border border-border bg-surface px-md py-sm">
              <span className="min-w-48 flex-1">
                <span className="block text-body-sm font-medium">{i.name}</span>
                <span className="block font-mono text-mono-sm text-text-muted">{[i.sku, i.hsn && `HSN ${i.hsn}`].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="text-body-sm text-text-muted">{i.unit} · {i.gstRate}%</span>
              <span className="w-28 text-right text-body-sm tabular-nums">{i.defaultRate !== null ? formatINR(i.defaultRate) : "—"}</span>
              <ItemForm item={i} labels={{ ...m.sales.items, category: t("inventory.category"), minStock: t("inventory.minStock", { unit: i.unit }) }} cancel={t("common.cancel")} editLabel={t("customer360.edit")} units={units} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
