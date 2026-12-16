import Link from "next/link";
import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getTallyItemsSettings } from "@/lib/data/tally";
import { ImportStockForm, UnitMapForm } from "./items-controls";

export const metadata = { title: "Tally stock items" };

/** TALLY-05: map Tally units to Leo units, choose whether closing stock comes in, and preview item matches. */
export default function TallyItemsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "tally.manage")) return <NoAccess message={t("common.noAccess")} />;
  const s = await getTallyItemsSettings(session);
  const unmapped = s.units.filter((u) => !u.mapped).length;
  const matched = s.items.filter((i) => i.match !== "new").length;

  return (
    <>
      <div>
        <Link href="/settings/tally" className="text-label-md text-info hover:underline">← {t("tally.title")}</Link>
        <h1 className="text-headline-lg">{t("tally.items.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("tally.items.subtitle")}</p>
      </div>

      {!s.connected ? (
        <Card><p className="text-body-sm text-text-muted">{t("writeback.notConnected")}</p></Card>
      ) : (
        <>
          <Card className="flex flex-col gap-md">
            <CardHeader title={t("tally.items.unitsTitle")} action={unmapped > 0 ? <Badge tone="warning">{t("tally.items.unmapped", { count: unmapped })}</Badge> : undefined} />
            <p className="text-body-sm text-text-muted">{t("tally.items.unitsHint")}</p>
            {s.units.length === 0 ? (
              <p className="text-body-sm text-text-muted">{t("tally.items.noUnits")}</p>
            ) : (
              <UnitMapForm units={s.units} companyUnits={s.companyUnits} labels={m.tally.items} />
            )}
          </Card>

          <Card className="flex flex-col gap-md">
            <CardHeader title={t("tally.items.stockTitle")} />
            <ImportStockForm on={s.importStock} labels={m.tally.items} />
          </Card>

          {s.items.length > 0 && (
            <Card className="flex flex-col gap-sm p-0">
              <div className="flex flex-wrap items-center justify-between gap-sm px-md pt-md">
                <h2 className="text-title-md">{t("tally.items.previewTitle")}</h2>
                <span className="text-label-md text-text-muted">{t("tally.previewCounts", { matched, new: s.items.length - matched })}</span>
              </div>
              <div className="max-h-96 overflow-auto">
                <table className="w-full border-collapse text-left text-body-sm">
                  <thead className="sticky top-0 border-b border-border bg-surface-subtle text-label-md text-text-muted">
                    <tr>
                      <th className="px-md py-sm">{t("tally.items.colTallyItem")}</th>
                      <th className="px-md py-sm text-right">{t("tally.items.colClosing")}</th>
                      <th className="px-md py-sm">{t("tally.colMatch")}</th>
                      <th className="px-md py-sm">{t("tally.items.colLeoItem")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {s.items.map((i) => (
                      <tr key={`${i.name}-${i.unit}`}>
                        <td className="px-md py-xs">{i.name}</td>
                        <td className="px-md py-xs text-right tabular-nums">{i.closing === null ? "—" : `${i.closing} ${i.unit}`}</td>
                        <td className="px-md py-xs">
                          <Badge tone={i.match === "new" ? "info" : i.match === "name" ? "warning" : "success"}>{t(`tally.items.match.${i.match}`)}</Badge>
                        </td>
                        <td className="px-md py-xs text-text-muted">
                          {i.itemId ? <Link href={`/inventory/${i.itemId}`} className="hover:underline">{i.itemName}</Link> : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </>
  );
}
