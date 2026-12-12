"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { setLocale } from "@/i18n/actions";
import { LOCALE_LABELS, LOCALES, type Locale } from "@/i18n/config";

export function LanguageSwitcher({ current, ariaLabel }: { current: Locale; ariaLabel: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-busy={pending}
      className="inline-flex items-center gap-xs rounded-md border border-border bg-canvas p-xs"
    >
      {LOCALES.map((locale) => {
        const selected = locale === current;
        return (
          <button
            key={locale}
            type="button"
            lang={locale}
            aria-pressed={selected}
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                await setLocale(locale);
                router.refresh();
              })
            }
            className={`rounded-sm px-sm py-xs text-label-sm ${
              selected
                ? "border border-border bg-surface text-on-surface"
                : "text-text-muted hover:text-on-surface"
            }`}
          >
            {LOCALE_LABELS[locale]}
          </button>
        );
      })}
    </div>
  );
}
