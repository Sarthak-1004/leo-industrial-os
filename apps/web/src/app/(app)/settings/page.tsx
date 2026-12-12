import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { CompanyForm } from "./company-form";
import { NoAccess } from "@/components/ui/no-access";

export const metadata = { title: "Settings" };

export default async function CompanySettingsPage() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.view")) return <NoAccess message={t("common.noAccess")} />;
  const { tenant } = session;

  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("settings.tabs.company")}</h1>
        <p className="text-body-sm text-text-muted">{t("settings.companySubtitle")}</p>
      </header>
      <CompanyForm
        readOnly={!can(session, "settings.manage")}
        values={{
          name: tenant.name,
          legalName: tenant.legal_name ?? "",
          gstin: tenant.gstin ?? "",
          address: tenant.address ?? "",
          udyamNumber: tenant.udyam_number ?? "",
          msmeCategory: tenant.msme_category ?? "",
          defaultLocale: tenant.default_locale,
        }}
        labels={{
          name: t("company.name"),
          legalName: t("company.legalName"),
          gstin: t("company.gstin"),
          address: t("company.address"),
          udyam: t("company.udyam"),
          msmeCategory: t("company.msmeCategory"),
          msmeNone: t("company.msmeNone"),
          micro: t("company.micro"),
          small: t("company.small"),
          medium: t("company.medium"),
          defaultLanguage: t("company.defaultLanguage"),
          optional: t("common.optional"),
          save: t("common.save"),
        }}
      />
    </>
  );
}
