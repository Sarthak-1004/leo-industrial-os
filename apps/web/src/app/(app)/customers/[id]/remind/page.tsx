import { notFound } from "next/navigation";
import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getCustomer360 } from "@/lib/data/collections";
import { getMessagingSettings } from "@/lib/data/messaging";
import { ReminderComposer } from "./reminder-composer";

export const metadata = { title: "Send reminder" };

export default function RemindPage(props: PageProps<"/customers/[id]/remind">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RemindContent {...props} />
    </Suspense>
  );
}

async function RemindContent({ params }: PageProps<"/customers/[id]/remind">) {
  const [{ t, m }, session, { id }] = await Promise.all([getTranslator(), getSession(), params]);
  if (!can(session, "reminders.send")) return <NoAccess message={t("common.noAccess")} />;
  const [data, settings] = await Promise.all([getCustomer360(session, id), getMessagingSettings(session)]);
  if (!data) notFound();
  const msmeTenant = session.tenant.msme_category === "micro" || session.tenant.msme_category === "small";

  return (
    <>
      <div>
        <h1 className="text-headline-lg">{t("reminders.title")}</h1>
        <p className="text-body-sm text-text-muted">{t("reminders.subtitle", { customer: data.customer.name })}</p>
      </div>
      <ReminderComposer
        customerId={data.customer.id}
        customerName={data.customer.name}
        company={session.tenant.name}
        contacts={data.contacts.filter((c) => c.phone).map((c) => ({ id: c.id, name: c.name, phone: c.phone!, consent: c.whatsappOptIn }))}
        invoices={data.invoices
          .filter((i) => i.status === "open" || i.status === "part_paid")
          .map((i) => ({ id: i.id, ref: i.invoiceRef, due: i.dueDate, balance: i.balance, daysOverdue: i.daysOverdue }))}
        defaultLanguage={data.customer.preferredLocale}
        msmeEnabled={msmeTenant && settings.msmeTemplateEnabled}
        msmeDeadline={data.balance.nextMsmeDeadline}
        waConnected={Boolean(settings.phoneNumberId)}
        quiet={{ start: settings.quietStart, end: settings.quietEnd }}
        labels={m.reminders}
      />
    </>
  );
}
