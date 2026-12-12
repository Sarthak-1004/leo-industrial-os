import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getSalesSettings } from "@/lib/data/sales";
import { NumberingForm } from "./numbering-form";

export const metadata = { title: "Numbering" };

export default function NumberingPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.manage")) return <NoAccess message={t("common.noAccess")} />;
  const settings = await getSalesSettings(session);
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("sales.numbering.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("sales.numbering.subtitle")}</p>
      </header>
      <Card><NumberingForm settings={settings} labels={m.sales.numbering} /></Card>
    </>
  );
}
