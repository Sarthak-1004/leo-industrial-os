import { en, type Messages } from "./messages/en";
import { gu } from "./messages/gu";
import { hi } from "./messages/hi";

export const LOCALES = ["en", "gu", "hi"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "leo-locale";

export const LOCALE_LABELS: Record<Locale, string> = { en: "EN", gu: "ગુજ", hi: "हिं" };

const dictionaries: Record<Locale, Messages> = { en, gu, hi };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

type Join<K, P> = K extends string ? (P extends string ? `${K}.${P}` : never) : never;
type Paths<T> = { [K in keyof T]: T[K] extends string ? K : Join<K, Paths<T[K]>> }[keyof T];
export type MessageKey = Paths<Messages>;
export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** The whole dictionary for a locale, for passing a section to client components. */
export function getDictionary(locale: Locale): Messages {
  return dictionaries[locale];
}

/** Fills {name} placeholders. Safe to use in client components. */
export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}

export function createTranslator(locale: Locale): Translate {
  const messages = dictionaries[locale];
  return (key, vars) => {
    const template = key
      .split(".")
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], messages);
    if (typeof template !== "string") return key;
    return vars
      ? template.replace(/\{(\w+)\}/g, (match, name: string) =>
          name in vars ? String(vars[name]) : match,
        )
      : template;
  };
}
