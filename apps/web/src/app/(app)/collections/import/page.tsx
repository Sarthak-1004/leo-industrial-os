import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { NoAccess } from "@/components/ui/no-access";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { Importer } from "./importer";

export const metadata = { title: "Import invoices" };

export default function ImportPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ImportPageContent />
    </Suspense>
  );
}

async function ImportPageContent() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "receivables.edit") || !can(session, "customers.create")) return <NoAccess message={t("common.noAccess")} />;
  return (
    <>
      <div>
        <h1 className="text-headline-lg">{t("importer.title")}</h1>
        <p className="max-w-3xl text-body-sm text-text-muted">{t("importer.subtitle")}</p>
      </div>
      <Importer labels={m.importer} aiEnabled={!session.demo && (process.env.AI_PROVIDER ?? (process.env.ANTHROPIC_API_KEY ? "anthropic" : "basic")) === "anthropic"} />
    </>
  );
}
