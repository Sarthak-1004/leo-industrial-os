import { Suspense } from "react";
import { NoAccess } from "@/components/ui/no-access";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { getEnquiry, getSalesSettings, listCustomerOptions, listItems } from "@/lib/data/sales";
import { addDaysIso, todayIso } from "@/lib/format";
import { QuotationBuilder } from "../quotation-builder";
import { totalsLabels } from "../totals-labels";

export const metadata = { title: "New quotation" };

export default function NewQuotationPage(props: PageProps<"/sales/quotations/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ searchParams }: PageProps<"/sales/quotations/new">) {
  const [{ t, m }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  if (!can(session, "quotations.create")) return <NoAccess message={t("common.noAccess")} />;
  const enquiryId = typeof params.enquiry === "string" ? params.enquiry : null;
  const [customers, items, settings, enquiry] = await Promise.all([
    listCustomerOptions(session),
    listItems(session),
    getSalesSettings(session),
    enquiryId ? getEnquiry(session, enquiryId) : Promise.resolve(null),
  ]);
  const today = todayIso(session.tenant.timezone);
  const lines = (enquiry?.lines ?? []).map((l) => {
    const item = items.find((i) => i.id === l.itemId);
    return { itemId: l.itemId, description: l.description, hsn: item?.hsn ?? null, qty: l.qty ? String(l.qty) : "", unit: l.unit ?? item?.unit ?? "kg", rate: item?.defaultRate ? String(item.defaultRate / 100) : "", discount: "0", gst: String(item?.gstRate ?? 18) };
  });
  return (
    <>
      <h1 className="text-headline-lg">{t("sales.quotations.new")}</h1>
      {enquiry && <p className="text-body-sm text-text-muted">{t("sales.quotations.fromEnquiry", { number: enquiry.enquiry.number })} · {enquiry.enquiry.requirement}</p>}
      <QuotationBuilder
        enquiryId={enquiry ? enquiry.enquiry.id : null}
        customers={customers}
        items={items}
        initial={{
          customerId: typeof params.customer === "string" ? params.customer : (enquiry?.enquiry.customerId ?? ""),
          quoteDate: today,
          validUntil: addDaysIso(today, settings.validityDays),
          terms: settings.terms ?? "",
          notes: "",
          lines,
        }}
        labels={m.sales.quotations}
        lineLabels={m.sales.lines}
        totalsLabels={totalsLabels(m)}
      />
    </>
  );
}
