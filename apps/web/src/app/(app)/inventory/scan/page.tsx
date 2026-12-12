import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { Scanner } from "./scanner";

export const metadata = { title: "Scan barcode" };

export default function ScanPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "inventory.view")) return <NoAccess message={t("common.noAccess")} />;
  return (
    <div className="flex max-w-xl flex-col gap-md">
      <div>
        <h1 className="text-headline-lg">{t("scan.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("scan.subtitle")}</p>
      </div>
      <Scanner labels={m.scan} />
    </div>
  );
}
