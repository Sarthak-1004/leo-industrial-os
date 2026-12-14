import { Suspense } from "react";
import { MfaCodeForm, MfaEnroll, MfaRemove, MfaRequiredToggle } from "@/components/auth/mfa-forms";
import { Card, CardHeader } from "@/components/ui/card";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { getSession, mfaApplies } from "@/lib/auth/session";
import { formatDay } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata = { title: "Security" };

export default function SecurityPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  );
}

/** PLAT-06: each person's authenticator app, and the owner's switch to require it. */
async function Content() {
  const [{ t, m }, session] = await Promise.all([getTranslator(), getSession()]);
  const factors = session.demo ? [] : ((await (await createSupabaseServerClient()).auth.mfa.listFactors()).data?.totp ?? []);
  const verified = session.aal === "aal2";

  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("mfa.settingsTitle")}</h1>
        <p className="text-body-sm text-text-muted">{t("mfa.settingsSubtitle")}</p>
      </header>

      <Card className="flex flex-col gap-md">
        <CardHeader title={t("mfa.appTitle")} />
        {factors.length === 0 ? (
          <>
            <p className="text-body-sm text-text-muted">{t("mfa.none")}</p>
            <MfaEnroll labels={m.mfa} />
          </>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {factors.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-sm py-sm">
                  <span className="flex flex-col">
                    <span className="text-body-md">{t("mfa.appName")}</span>
                    <span className="text-label-md text-text-muted">{t("mfa.addedOn", { date: formatDay(f.created_at.slice(0, 10)) })}</span>
                  </span>
                  {!(session.tenant.mfa_required && mfaApplies(session.role)) && <MfaRemove factorId={f.id} labels={m.mfa} />}
                </li>
              ))}
            </ul>
            {verified ? (
              <p className="text-label-md text-success-text">{t("mfa.sessionVerified")}</p>
            ) : (
              <div className="flex flex-col gap-sm">
                <p className="text-body-sm text-text-muted">{t("mfa.verifySession")}</p>
                <MfaCodeForm factorId={factors[0].id} labels={m.mfa} />
              </div>
            )}
          </>
        )}
      </Card>

      {session.role === "owner" && (
        <Card className="flex flex-col gap-md">
          <CardHeader title={t("mfa.requireTitle")} />
          {!verified && !session.tenant.mfa_required && <p className="text-body-sm text-text-muted">{t("mfa.requireNeedsVerify")}</p>}
          <MfaRequiredToggle required={session.tenant.mfa_required} labels={m.mfa} />
        </Card>
      )}
    </>
  );
}
