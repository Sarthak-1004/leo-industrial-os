import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { listMembers } from "@/lib/data/collections";
import { listCustomerOptions } from "@/lib/data/sales";
import { addDaysIso, todayIso } from "@/lib/format";
import { EnquiryForm } from "../enquiry-form";

export const metadata = { title: "New enquiry" };

export default function NewEnquiryPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "enquiries.create")) return <NoAccess message={t("common.noAccess")} />;
  const [customers, members] = await Promise.all([listCustomerOptions(session), listMembers(session)]);
  return (
    <>
      <h1 className="text-headline-lg">{t("sales.enquiries.new")}</h1>
      <EnquiryForm
        customers={customers}
        members={members}
        me={session.user.id}
        tomorrow={addDaysIso(todayIso(session.tenant.timezone), 1)}
        labels={m.sales.enquiries}
        sources={m.sales.sources}
        optional={t("common.optional")}
      />
    </>
  );
}
