import { connection } from "next/server";
import { Suspense } from "react";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getTranslator } from "@/i18n/server";
import { isDemoMode } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AcceptInviteForm } from "./accept-form";

export const metadata = { title: "Accept invitation" };

async function Invite({ params }: { params: PageProps<"/invite/[token]">["params"] }) {
  const [{ token }, { locale, t }] = await Promise.all([params, getTranslator()]);
  let signedIn = false;
  await connection();
  if (!isDemoMode()) {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase.auth.getClaims();
    signedIn = Boolean(data?.claims?.sub);
  }

  return (
    <div lang={locale} className="flex min-h-screen items-center justify-center p-md">
      <Card className="flex w-full max-w-md flex-col gap-lg p-lg">
        <div>
          <h1 className="text-headline-lg">{t("invite.title")}</h1>
          <p className="text-body-sm text-text-muted">{t("invite.body")}</p>
        </div>
        {signedIn ? (
          <AcceptInviteForm
            token={token}
            labels={{ yourName: t("onboarding.yourName"), accept: t("invite.accept"), optional: t("common.optional") }}
          />
        ) : (
          <ButtonLink
            href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}
            variant="primary"
            className="min-h-12"
          >
            {t("login.signIn")}
          </ButtonLink>
        )}
      </Card>
    </div>
  );
}

export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <Invite params={params} />
    </Suspense>
  );
}
