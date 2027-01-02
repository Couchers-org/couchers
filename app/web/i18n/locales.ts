// The name of the cookie storing the current locale.
export const LOCALE_COOKIE_NAME = "NEXT_LOCALE";

// Final fallback locale if none other matches. Always available.
export const DEFAULT_LOCALE = "en";

// Locales which don't rely on translation progress.
export const ALWAYS_AVAILABLE_LOCALES = ["en", "en-US"];

// Locales which only affect date/number formatting and have no translations of their own.
export const FORMAT_ONLY_LOCALES = ["en-US"];

// Autonym = a language name as written in its own language.
export const LOCALE_AUTONYMS: Record<string, string> = {
  ar: "العربية",
  ca: "Català",
  cs: "Čeština",
  de: "Deutsch",
  en: "English",
  "en-US": "English (US)",
  es: "Español",
  fr: "Français",
  he: "עברית",
  hi: "हिन्दी",
  hu: "Magyar",
  it: "Italiano",
  ja: "日本語",
  "nb-NO": "Norsk (bokmål)",
  nl: "Nederlands",
  pl: "Polski",
  pt: "Português (Portugal)",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
  sv: "Svenska",
  tr: "Türkçe",
  uk: "Українська",
  "zh-Hans": "中文（简体）",
  "zh-Hant": "中文（繁體）",
};

// Locales whose Intl API-based formatting differs from their literal code
// (translations are unaffected). Mirrors the backend's remap in
// couchers/i18n/locales.py.
const FORMAT_LOCALE_REMAP: Record<string, string> = { en: "en-001" };

/** Maps locale code to the one that should be used for Intl date/number formatting. */
export function toFormatLocale(locale: string): string {
  return FORMAT_LOCALE_REMAP[locale] ?? locale;
}
