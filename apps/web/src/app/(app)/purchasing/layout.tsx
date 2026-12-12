import { Suspense } from "react";
import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { SalesTabLinks } from "../sales/sales-tab-links";

export default function PurchasingLayout({ children }: LayoutProps<"/purchasing">) {
  return (
    <>
      <Suspense fallback={<div className="h-9 border-b border-border" />}>
        <Tabs />
      </Suspense>
      {children}
    </>
  );
}

async function Tabs() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "purchasing.view") && !can(session, "inventory.view")) return null;
  const tabs = [
    can(session, "purchasing.view") && { href: "/purchasing/orders", label: t("purchasing.tabs.orders") },
    { href: "/purchasing/suppliers", label: t("purchasing.tabs.suppliers") },
  ].filter((x): x is { href: string; label: string } => Boolean(x));
  return <SalesTabLinks tabs={tabs} ariaLabel={t("purchasing.title")} />;
}
