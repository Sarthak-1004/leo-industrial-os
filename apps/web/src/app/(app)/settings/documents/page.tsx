import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getDocumentSettings } from "@/lib/data/settings";
import { DocumentsForm } from "./documents-form";

export const metadata = { title: "Documents" };

export default function DocumentsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.manage")) return <NoAccess message={t("common.noAccess")} />;
  const settings = await getDocumentSettings(session);
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("documents.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("documents.subtitle")}</p>
      </header>
      <Card><DocumentsForm settings={settings} labels={m.documents} /></Card>
    </>
  );
}
