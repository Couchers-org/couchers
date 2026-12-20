/**
 * Builds an `Accept-Language` header value from locales, e.g. `["pt-BR", "pt"]` gives `"pt-BR,pt;q=0.9"`.
 * Needed so geocoding results come back in the user's language.
 */
export function toAcceptLanguage(locales: readonly string[]): string | undefined {
  if (locales.length === 0) {
    return undefined;
  }
  return locales
    .map((locale, index) => (index === 0 ? locale : `${locale};q=${Math.max(1 - index * 0.1, 0.1).toFixed(1)}`))
    .join(",");
}
