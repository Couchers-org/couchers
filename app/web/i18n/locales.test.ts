import { allLanguages } from "i18n/allLanguages";

import { LOCALE_AUTONYMS, toFormatLocale } from "./locales";

describe("LOCALE_AUTONYMS", () => {
  it("has an autonym for every language in allLanguages.js", () => {
    for (const locale of allLanguages) {
      expect(LOCALE_AUTONYMS[locale]).toBeDefined();
    }
  });
});

describe("toFormatLocale", () => {
  it("remaps en to en-001 for international date/number formatting", () => {
    expect(toFormatLocale("en")).toBe("en-001");
  });

  it("leaves other locales, including en-US, unchanged", () => {
    expect(toFormatLocale("en-US")).toBe("en-US");
    expect(toFormatLocale("fr")).toBe("fr");
  });
});
