import { Suspense } from "react";
import { ButtonAnchor } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { getSession } from "@/lib/auth/session";

export const metadata = { title: "Your data" };

export default function DataPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

/** DATA-07: the owner can take all of the company's data out of Leo at any time. */
async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (session.role !== "owner") return <NoAccess message={t("dataExport.ownerOnly")} />;
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("dataExport.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("dataExport.subtitle")}</p>
      </header>
      <Card className="flex flex-col gap-md">
        <CardHeader title={t("dataExport.allTitle")} />
        <ul className="list-disc pl-lg text-body-sm text-text-muted">
          <li>{t("dataExport.what")}</li>
          <li>{t("dataExport.files")}</li>
          <li>{t("dataExport.logged")}</li>
        </ul>
        {session.demo ? (
          <p className="text-body-sm text-text-muted">{t("common.demoBanner")}</p>
        ) : (
          <ButtonAnchor href="/settings/data/export" variant="primary" icon="download" className="self-start">{t("dataExport.download")}</ButtonAnchor>
        )}
      </Card>
    </>
  );
}
