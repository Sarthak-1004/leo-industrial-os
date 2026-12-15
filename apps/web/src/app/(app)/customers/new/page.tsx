import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { NoAccess } from "@/components/ui/no-access";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { CustomerForm } from "../customer-form";

export const metadata = { title: "New customer" };

export default function NewCustomerPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewCustomerPageContent />
    </Suspense>
  );
}

async function NewCustomerPageContent() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "customers.create")) return <NoAccess message={t("common.noAccess")} />;
  const members = await listMembers(session);
  return (
    <>
      <h1 className="text-headline-lg">{t("customers.form.createTitle")}</h1>
      <CustomerForm members={members} labels={m.customers.form} optional={t("common.optional")} defaultLocale={session.tenant.default_locale} gstLabels={{ fetch: t("admin.gst.fetch"), fetched: t("admin.gst.fetched") }}
        cardLabels={{ scan: t("card.scan"), reading: t("card.reading"), filled: t("card.filled") }} />
    </>
  );
}
