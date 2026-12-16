import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { SupplierForm } from "../supplier-form";

export const metadata = { title: "New supplier" };

export default function NewSupplierPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "purchasing.create") && !can(session, "inventory.move")) return <NoAccess message={t("common.noAccess")} />;
  return (
    <>
      <h1 className="text-headline-lg">{t("suppliers.new")}</h1>
      <SupplierForm labels={m.suppliers} optional={t("common.optional")} gstLabels={{ fetch: t("admin.gst.fetch"), fetched: t("admin.gst.fetched") }} />
    </>
  );
}
