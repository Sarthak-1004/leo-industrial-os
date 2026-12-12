import "server-only";
import { cookies } from "next/headers";
import { createTranslator, DEFAULT_LOCALE, getDictionary, isLocale, LOCALE_COOKIE, type Locale } from "./config";

/**
 * Reads the user's language from a cookie. This is a runtime API, so callers must
 * render inside a <Suspense> boundary (cacheComponents is enabled).
 * Phase 1 will prefer the language stored on the user's profile.
 */
export async function getLocale(): Promise<Locale> {
  const value = (await cookies()).get(LOCALE_COOKIE)?.value;
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

export async function getTranslator() {
  const locale = await getLocale();
  return { locale, t: createTranslator(locale), m: getDictionary(locale) };
}
