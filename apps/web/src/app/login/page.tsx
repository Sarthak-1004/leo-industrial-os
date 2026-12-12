import { Suspense } from "react";
import { LanguageSwitcher } from "@/components/shell/language-switcher";
import { getTranslator } from "@/i18n/server";
import { loginMethod } from "@/lib/auth/email-login";
import { getAuthProviders } from "@/lib/auth/providers";
import { LoginForm, type LoginLabels } from "./login-form";

export const metadata = { title: "Sign in" };

async function LoginScreen({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const [{ locale, t }, params, providers] = await Promise.all([getTranslator(), searchParams, getAuthProviders()]);
  const next = typeof params.next === "string" ? params.next : "/";

  const labels: LoginLabels = {
    signIn: t("login.signIn"),
    signInEmail: t("login.signInEmail"),
    signInButton: t("login.signInButton"),
    mobileLabel: t("login.mobileLabel"),
    emailLabel: t("login.emailLabel"),
    sendOtp: t("login.sendOtp"),
    useEmail: t("login.useEmail"),
    useMobile: t("login.useMobile"),
    verifyTitle: t("login.verifyTitle"),
    linkHint: t("login.linkHint"),
    otpLabel: t("login.otpLabel"),
    verify: t("login.verify"),
    changeTarget: t("login.changeTarget"),
    errors: {
      invalidMobile: t("login.errors.invalidMobile"),
      invalidEmail: t("login.errors.invalidEmail"),
      invalidOtp: t("login.errors.invalidOtp"),
      sendFailed: t("login.errors.sendFailed"),
      verifyFailed: t("login.errors.verifyFailed"),
      demoMode: t("login.errors.demoMode"),
      phoneUnavailable: t("login.errors.phoneUnavailable"),
      existingAccount: t("login.errors.existingAccount"),
      notConfigured: t("login.errors.notConfigured"),
    },
  };

  return (
    <div lang={locale} className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-navy p-2xl text-on-navy lg:flex">
        <div className="flex items-center gap-sm text-title-md">
          <span className="flex h-7 w-7 items-center justify-center rounded-sm bg-kesarix-orange text-on-kesarix-orange">L</span>
          Leo Industrial OS
        </div>
        <div className="flex flex-col gap-md">
          <span className="h-1 w-12 rounded-full bg-kesarix-orange" aria-hidden="true" />
          <p className="max-w-md text-display-md">{t("login.tagline")}</p>
        </div>
        <span className="text-label-md text-navy-muted">KesariX Technology</span>
      </section>

      <section className="flex flex-col items-center justify-center gap-lg p-lg">
        <div className="flex w-full max-w-sm flex-col gap-lg">
          <div className="flex justify-end">
            <LanguageSwitcher current={locale} ariaLabel={t("topbar.language")} />
          </div>
          <div className="lg:hidden">
            <p className="text-headline-lg">Leo</p>
            <p className="text-body-md text-text-muted">{t("login.tagline")}</p>
          </div>
          {params.link === "expired" && (
            <p role="alert" className="rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text">{t("login.linkExpired")}</p>
          )}
          <LoginForm next={next} labels={labels} phoneEnabled={providers.phone} method={loginMethod()} />
        </div>
      </section>
    </div>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <LoginScreen searchParams={searchParams} />
    </Suspense>
  );
}
