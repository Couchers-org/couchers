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

/**
 * Localizes a USD amount, e.g. "$1,234" (en-US), "US$1,234" (en), "1 234 $US" (fr), "1.234 USD" (de).
 *
 * By default, ensures the currency is unambiguous in the current locale (e.g. "US$").
 * Use symbolOnly=true only if context already clarifies the currency.
 */
export function localizeUSD(
  amount: number,
  locale: string,
  { symbolOnly = false }: { symbolOnly?: boolean } = {},
): string {
  // Show cents (always 2 digits) only when the amount actually has a fractional part,
  // e.g. 1 -> "$1", 1.1 -> "$1.10", 1.11 -> "$1.11".
  const hasCents = !Number.isInteger(amount);
  return getIntlNumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: symbolOnly ? "narrowSymbol" : getUSDCurrencyDisplay(locale),
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

/** Gets the currency sign that localizeUSD uses for a locale with symbolOnly, and which side of the amount it goes on. */
export function getShortUSDSymbol(locale: string): { symbol: string; position: "before" | "after" } {
  const parts = getIntlNumberFormat(locale, {
    style: "currency",
    currency: "USD",
    currencyDisplay: "narrowSymbol",
  }).formatToParts(0);
  const symbolIndex = parts.findIndex((part) => part.type === "currency");
  const amountIndex = parts.findIndex((part) => part.type === "integer");
  return {
    symbol: parts[symbolIndex]?.value ?? "$",
    position: symbolIndex > amountIndex ? "after" : "before",
  };
}
