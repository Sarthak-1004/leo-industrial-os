import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Card } from "@/components/ui/card";
import { getTranslator } from "@/i18n/server";
import { signOut } from "@/app/login/actions";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { OnboardingForm } from "./onboarding-form";
import { PACKS } from "@/lib/packs";

export const metadata = { title: "Set up your company" };

async function Onboarding() {
  await connection();
  if (isDemoMode()) redirect("/");
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect("/login?next=/onboarding");

  const { locale, t } = await getTranslator();
  return (
    <div lang={locale} className="flex min-h-screen items-start justify-center p-md lg:items-center lg:p-lg">
      <Card className="flex w-full max-w-lg flex-col gap-lg p-lg">
        <div>
          <h1 className="text-headline-lg">{t("onboarding.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("onboarding.subtitle")}</p>
        </div>
        <OnboardingForm
          defaultLocale={locale}
          labels={{
            yourName: t("onboarding.yourName"),
            name: t("company.name"),
            legalName: t("company.legalName"),
            gstin: t("company.gstin"),
            address: t("company.address"),
            defaultLanguage: t("company.defaultLanguage"),
            optional: t("common.optional"),
            pack: t("packs.label"),
            packs: PACKS.map((p) => ({ value: p, label: t(`packs.names.${p}`) })),
            create: t("onboarding.create"),
          }}
        />
        <p className="text-label-md text-text-muted">{t("onboarding.invitedHint")}</p>
        <form action={signOut}>
          <button type="submit" className="text-label-md text-info hover:underline">
            {t("common.signOut")}
          </button>
        </form>
      </Card>
    </div>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <Onboarding />
    </Suspense>
  );
}
