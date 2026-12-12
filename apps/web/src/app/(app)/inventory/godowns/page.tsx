import { Suspense } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listBatchStock, listLocations } from "@/lib/data/operate";
import { AddGodown, GodownRow } from "./godown-controls";

export const metadata = { title: "Godowns" };

export default function GodownsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  const [locations, stock] = await Promise.all([listLocations(session, "all"), listBatchStock(session)]);
  const items = new Map<string, Set<string>>();
  for (const b of stock) if (b.onHand > 0) items.set(b.locationId, (items.get(b.locationId) ?? new Set()).add(b.itemId));
  const manage = can(session, "settings.manage");
  const godowns = locations.filter((l) => l.kind === "godown");
  const workers = locations.filter((l) => l.kind === "job_worker");
  return (
    <>
      <div>
        <h1 className="text-headline-lg">{t("godowns.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("godowns.subtitle")}</p>
      </div>
      <Card className="flex flex-col gap-md">
        <ul className="flex flex-col divide-y divide-border">
          {godowns.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center justify-between gap-sm py-sm">
              {manage ? <GodownRow godown={g} labels={m.godowns} /> : <span className="text-body-md font-medium">{g.name}</span>}
              <span className="flex items-center gap-sm text-label-md text-text-muted">
                {g.isDefault && <Badge tone="brand">{t("godowns.default")}</Badge>}
                {t("inventory.views.all")}: {items.get(g.id)?.size ?? 0}
              </span>
            </li>
          ))}
        </ul>
        {godowns.length <= 1 && <p className="text-body-sm text-text-muted">{t("godowns.empty")}</p>}
        {manage && <AddGodown labels={m.godowns} />}
      </Card>
      {workers.length > 0 && (
        <Card className="flex flex-col gap-sm">
          <h2 className="text-title-md">{t("godowns.atJobWorkers")}</h2>
          <ul className="flex flex-col divide-y divide-border text-body-sm">
            {workers.map((w) => (
              <li key={w.id} className="flex justify-between py-sm">
                <span>{w.name}</span>
                <span className="text-text-muted">{t("inventory.views.all")}: {items.get(w.id)?.size ?? 0}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
