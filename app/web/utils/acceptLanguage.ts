/**
 * Builds an `Accept-Language` value from locales, most preferred first, e.g.
 * `["pt-BR", "pt", "en"]` gives `"pt-BR,pt;q=0.9,en;q=0.8"`. The descending
 * q-values make the order explicit, since entries without one all weigh the same.
 * Returns `undefined` for an empty list.
 */
export function toAcceptLanguage(locales: readonly string[]): string | undefined {
  if (locales.length === 0) {
    return undefined;
  }
  return locales
    .map((locale, index) => (index === 0 ? locale : `${locale};q=${Math.max(1 - index * 0.1, 0.1).toFixed(1)}`))
    .join(",");
}
