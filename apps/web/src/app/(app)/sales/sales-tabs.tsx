import { Suspense } from "react";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { SalesTabLinks } from "./sales-tab-links";

/** Tabs depend on the user's language and permissions, so they render in their own Suspense boundary. */
export function SalesTabs() {
  return (
    <Suspense fallback={<div className="h-9 border-b border-border" />}>
      <Tabs />
    </Suspense>
  );
}

async function Tabs() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  const tabs = [
    can(session, "enquiries.view") && { href: "/sales/enquiries", label: t("sales.tabs.enquiries") },
    can(session, "quotations.view") && { href: "/sales/quotations", label: t("sales.tabs.quotations") },
    can(session, "orders.view") && { href: "/sales/orders", label: t("sales.tabs.orders") },
    (can(session, "quotations.create") || can(session, "inventory.move")) && { href: "/sales/items", label: t("sales.tabs.items") },
  ].filter((x): x is { href: string; label: string } => Boolean(x));
  return <SalesTabLinks tabs={tabs} ariaLabel={t("sales.title")} />;
}
