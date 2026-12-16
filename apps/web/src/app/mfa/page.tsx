import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { signOut } from "@/app/login/actions";
import { MfaCodeForm, MfaEnroll } from "@/components/auth/mfa-forms";
import { Card } from "@/components/ui/card";
import { getTranslator } from "@/i18n/server";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = { title: "Two-step verification" };

/** PLAT-06: where an owner or admin lands when their company requires MFA and this session has not passed it. */
async function MfaScreen() {
  await connection();
  if (isDemoMode()) redirect("/");
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect("/login");
  if (data.claims.aal === "aal2") redirect("/");
  const [{ locale, t, m }, { data: factors }] = await Promise.all([getTranslator(), supabase.auth.mfa.listFactors()]);
  const factor = factors?.totp[0] ?? null;

  return (
    <div lang={locale} className="flex min-h-screen items-start justify-center p-md lg:items-center lg:p-lg">
      <Card className="flex w-full max-w-md flex-col gap-lg p-lg">
        <div>
          <h1 className="text-headline-lg">{t("mfa.title")}</h1>
          <p className="text-body-sm text-text-muted">{factor ? t("mfa.enterCode") : t("mfa.requiredSetUp")}</p>
        </div>
        {factor ? <MfaCodeForm factorId={factor.id} next="/" labels={m.mfa} /> : <MfaEnroll next="/" labels={m.mfa} />}
        <p className="text-label-md text-text-muted">{t("mfa.lostDevice")}</p>
        <form action={signOut}>
          <button type="submit" className="text-label-md text-info hover:underline">
            {t("common.signOut")}
          </button>
        </form>
      </Card>
    </div>
  );
}

export default function MfaPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <MfaScreen />
    </Suspense>
  );
}
