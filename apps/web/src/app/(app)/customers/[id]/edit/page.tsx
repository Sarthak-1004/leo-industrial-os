import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { notFound } from "next/navigation";
import { NoAccess } from "@/components/ui/no-access";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCustomer360, listMembers } from "@/lib/data/collections";
import { CustomerForm } from "../../customer-form";
import { ArchiveCustomer } from "./archive-customer";

export const metadata = { title: "Edit customer" };

export default function EditCustomerPage(props: PageProps<"/customers/[id]/edit">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <EditCustomerPageContent {...props} />
    </Suspense>
  );
}

async function EditCustomerPageContent({ params }: PageProps<"/customers/[id]/edit">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "customers.edit")) return <NoAccess message={t("common.noAccess")} />;
  const [data, members] = await Promise.all([getCustomer360(session, id), listMembers(session)]);
  if (!data) notFound();
  const { customer } = data;

  return (
    <>
      <h1 className="text-headline-lg">
        {t("customers.form.editTitle")} · {customer.name}
      </h1>
      <CustomerForm customer={customer} members={members} labels={m.customers.form} optional={t("common.optional")} defaultLocale={customer.preferredLocale} gstLabels={{ fetch: t("admin.gst.fetch"), fetched: t("admin.gst.fetched") }} />
      {can(session, "customers.archive") && (
        <ArchiveCustomer
          customerId={customer.id}
          archived={customer.archived}
          labels={{ archive: t("customers.form.archive"), unarchive: t("customers.form.unarchive"), hint: t("customers.form.archiveHint") }}
        />
      )}
    </>
  );
}
