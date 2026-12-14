import { getTranslator } from "@/i18n/server";
import { can, getSession } from "@/lib/auth/session";
import { CompanyForm } from "./company-form";
import { NoAccess } from "@/components/ui/no-access";
import { getSetupProgress, SETUP_STEPS } from "@/lib/data/settings";
import { setSetupDismissed } from "./actions";

export const metadata = { title: "Settings" };

export default async function CompanySettingsPage() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "settings.view")) return <NoAccess message={t("common.noAccess")} />;
  const { tenant } = session;
  const setup = can(session, "settings.manage") ? await getSetupProgress(session) : null;
  const setupHidden = setup?.dismissed && SETUP_STEPS.some((step) => !setup.done[step]);

  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("settings.tabs.company")}</h1>
        <p className="text-body-sm text-text-muted">{t("settings.companySubtitle")}</p>
      </header>
      {setupHidden && (
        <form action={setSetupDismissed}>
          <input type="hidden" name="dismissed" value="false" />
          <button type="submit" className="text-label-md text-info hover:underline">{t("setup.show")}</button>
        </form>
      )}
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
