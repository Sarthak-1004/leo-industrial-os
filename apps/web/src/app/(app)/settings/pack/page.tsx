import { Suspense } from "react";
import { ActionForm } from "@/components/ui/action-form";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { setVerticalPack } from "@/lib/billing/pack-actions";
import { PACK_DEFINITIONS, PACKS } from "@/lib/packs";

export const metadata = { title: "Industry pack" };

export default function PackPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

/** Vertical packs: industry defaults for units, item categories, batches and quotation terms. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.manage")) return <NoAccess message={t("common.noAccess")} />;
  const current = session.tenant.vertical_pack;
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("packs.title")}</h1>
        <p className="max-w-3xl text-body-sm text-text-muted">{t("packs.subtitle")}</p>
      </header>
      <ul className="grid gap-md md:grid-cols-3">
        {PACKS.map((p) => (
          <li key={p}>
            <Card className={`flex h-full flex-col gap-sm ${p === current ? "border-kesarix-orange" : ""}`}>
              <p className="text-title-md">{t(`packs.names.${p}`)}</p>
              <p className="text-body-sm text-text-muted">{t(`packs.descriptions.${p}`)}</p>
              <p className="text-label-md text-text-muted">{t("packs.units", { units: PACK_DEFINITIONS[p].units.join(", ") })}</p>
              <div className="mt-auto">
                {p === current ? (
                  <p className="text-label-lg text-kesarix-orange-text">{t("packs.current")}</p>
                ) : (
                  !session.demo && <ActionForm action={setVerticalPack} hidden={{ pack: p }} submit={t("packs.apply")} variant="secondary" />
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
