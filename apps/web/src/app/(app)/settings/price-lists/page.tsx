import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardHeader } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import type { Translate } from "@/i18n/config";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listPriceLists, type PriceList } from "@/lib/data/admin";
import { listItems, type Item } from "@/lib/data/sales";
import { archivePriceList, savePriceList } from "@/lib/operate/admin-actions";

export const metadata = { title: "Price lists" };

export default function PriceListsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

const rupees = (paise: number | undefined) => (paise === undefined ? "" : (paise / 100).toFixed(2));

function ListFields({ list, items, t }: { list?: PriceList; items: Item[]; t: Translate }) {
  const rates = new Map(list?.items.map((i) => [i.itemId, i.ratePaise]));
  return (
    <>
      <Field label={t("admin.priceLists.name")} name="name" defaultValue={list?.name ?? ""} required minLength={2} maxLength={80} className="max-w-sm" />
      <div className="max-h-96 overflow-y-auto rounded-md border border-border">
        <table className="w-full border-collapse text-left text-body-sm">
          <tbody className="divide-y divide-border">
            {items.map((i) => (
              <tr key={i.id}>
                <td className="px-sm py-xs">{i.name}{i.sku && <span className="ml-xs font-mono text-label-sm text-text-muted">{i.sku}</span>}</td>
                <td className="w-40 px-sm py-xs">
                  <input
                    name={`rate:${i.id}`}
                    inputMode="decimal"
                    aria-label={`${t("admin.priceLists.rate")}: ${i.name}`}
                    placeholder={i.unit}
                    defaultValue={rupees(rates.get(i.id))}
                    className="min-h-9 w-full rounded-sm border border-border px-sm text-right tabular-nums"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** QUO-12: a rate per item for each customer group. Blank rates are not on the list. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "quotations.approve")) return <NoAccess message={t("common.noAccess")} />;
  const [lists, items] = await Promise.all([listPriceLists(session), listItems(session)]);
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("admin.priceLists.title")}</h1>
        <p className="max-w-3xl text-body-sm text-text-muted">{t("admin.priceLists.subtitle")}</p>
      </header>
      {lists.length === 0 && <p className="text-body-sm text-text-muted">{t("admin.priceLists.empty")}</p>}
      {lists.map((l) => (
        <Card key={l.id} className="flex flex-col gap-sm">
          <CardHeader
            title={`${l.name} · ${t("admin.priceLists.items", { count: l.items.length })} · ${t("admin.priceLists.customers", { count: l.customers })}`}
            action={<ActionForm action={archivePriceList} hidden={{ listId: l.id }} submit={t("admin.archive")} variant="ghost" confirm={t("admin.archiveConfirm")} />}
          />
          <ActionForm action={savePriceList} hidden={{ listId: l.id }} submit={t("admin.save")} className="flex flex-col gap-sm">
            <ListFields list={l} items={items} t={t} />
          </ActionForm>
        </Card>
      ))}
      {!session.demo && (
        <Card className="flex flex-col gap-sm">
          <CardHeader title={t("admin.add")} />
          <ActionForm action={savePriceList} submit={t("admin.add")} icon="add" className="flex flex-col gap-sm">
            <ListFields items={items} t={t} />
          </ActionForm>
        </Card>
      )}
    </>
  );
}
