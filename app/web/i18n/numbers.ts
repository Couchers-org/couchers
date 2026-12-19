import { toFormatLocale } from "i18n/locales";

// Creating Intl.NumberFormat every time is slow, so cache one per locale+options.
const intlNumberFormatCache = new Map<string, Intl.NumberFormat>();

/** Gets a cached Intl.NumberFormat, applying our locale -> format-locale mapping. */
function getIntlNumberFormat(locale: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const formatLocale = toFormatLocale(locale);
  const cacheKey = JSON.stringify({ ...options, locale: formatLocale });
  let format = intlNumberFormatCache.get(cacheKey);
  if (!format) {
    format = new Intl.NumberFormat(formatLocale, options);
    intlNumberFormatCache.set(cacheKey, format);
  }
  return format;
}

/** Localizes a plain number, e.g. 8412 -> "8,412" / "8.412" depending on locale. */
export function localizeNumber(value: number, locale: string, maximumFractionDigits = 0): string {
  return getIntlNumberFormat(locale, { maximumFractionDigits }).format(value);
}

/** Localizes a USD amount, e.g. "$1,234" / "1.234 $" depending on locale. */
export function localizeUSD(amount: number, locale: string): string {
  // Show cents (always 2 digits) only when the amount actually has a fractional part,
  // e.g. 1 -> "$1", 1.1 -> "$1.10", 1.11 -> "$1.11".
  const hasCents = !Number.isInteger(amount);
  return getIntlNumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);
}
