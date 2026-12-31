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

const usdCurrencyDisplayCache = new Map<string, "symbol" | "code">();

/**
 * Gets the display format for USD amounts for a locale:
 * en-US: "$" (symbol, unambiguous)
 * otherwise: prefer code ("US$") to symbol (USD), unless code is only "$".
 */
function getUSDCurrencyDisplay(locale: string): "symbol" | "code" {
  let display = usdCurrencyDisplayCache.get(locale);
  if (!display) {
    const symbol = getIntlNumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay: "symbol" })
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value;
    // Assume a currency symbol containing a letter is explicit (e.g. "US$", vs "$")
    const isExplicit = !!symbol && /\p{L}/u.test(symbol);
    const isUS = new Intl.Locale(toFormatLocale(locale)).maximize().region === "US";
    display = isExplicit || isUS ? "symbol" : "code";
    usdCurrencyDisplayCache.set(locale, display);
  }
  return display;
}

/** Localizes a USD amount, e.g. "$1,234" (en-US), "US$1,234" (en), "1 234 $US" (fr), "1.234 USD" (de). */
export function localizeUSD(amount: number, locale: string): string {
  // Show cents (always 2 digits) only when the amount actually has a fractional part,
  // e.g. 1 -> "$1", 1.1 -> "$1.10", 1.11 -> "$1.11".
  const hasCents = !Number.isInteger(amount);
  return getIntlNumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: getUSDCurrencyDisplay(locale),
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** Gets the USD currency symbol or code that localizeUSD uses for a locale, e.g. "$" (en-US), "US$" (en) or "USD" (de). */
export function getUSDSymbol(locale: string): string {
  return (
    getIntlNumberFormat(locale, { style: "currency", currency: "USD", currencyDisplay: getUSDCurrencyDisplay(locale) })
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value ?? "USD"
  );
}
