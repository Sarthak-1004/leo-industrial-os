import { redirect } from "next/navigation";
import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";

export const metadata = { title: "Purchasing" };

export default function PurchasingPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (can(session, "purchasing.view")) redirect("/purchasing/orders");
  if (can(session, "inventory.view")) redirect("/purchasing/suppliers");
  return <NoAccess message={t("common.noAccess")} />;
}
