import { ALWAYS_AVAILABLE_LOCALES } from "i18n/locales";
import { classifyTranslationStage, getTranslationStage, TranslationStage } from "i18n/translations";

describe("classifyTranslationStage", () => {
  it("returns JustStarted below 20%", () => {
    expect(classifyTranslationStage(0)).toBe(TranslationStage.JustStarted);
    expect(classifyTranslationStage(0.19)).toBe(TranslationStage.JustStarted);
  });

  it("returns EarlyStage from 20% (inclusive) to 50%", () => {
    expect(classifyTranslationStage(0.2)).toBe(TranslationStage.EarlyStage);
    expect(classifyTranslationStage(0.49)).toBe(TranslationStage.EarlyStage);
  });

  it("returns Midway from 50% (inclusive) to 80%", () => {
    expect(classifyTranslationStage(0.5)).toBe(TranslationStage.Midway);
    expect(classifyTranslationStage(0.79)).toBe(TranslationStage.Midway);
  });

  it("returns AlmostDone from 80% (inclusive) to 100%", () => {
    expect(classifyTranslationStage(0.8)).toBe(TranslationStage.AlmostDone);
    expect(classifyTranslationStage(0.99)).toBe(TranslationStage.AlmostDone);
  });

  it("returns Complete at 100%", () => {
    expect(classifyTranslationStage(1)).toBe(TranslationStage.Complete);
  });
});

describe("getTranslationStage", () => {
  const STATS_MODULE = "i18n/translationStats.gen.json";

  // Stats are loaded on import, so each test needs a fresh module.
  beforeEach(() => jest.resetModules());

  afterEach(() => {
    jest.dontMock(STATS_MODULE);
  });

  it("Uses the generated stats", async () => {
    jest.doMock(STATS_MODULE, () => [{ code: "fr", translated_percent: 50 }], { virtual: true });
    const { getTranslationStage } = await import("i18n/translations");

    expect(getTranslationStage("fr")).toBe(TranslationStage.Midway);
    expect(getTranslationStage("es")).toBe(TranslationStage.JustStarted);
  });

  it("Returns complete for always available locales", () => {
    for (const locale of ALWAYS_AVAILABLE_LOCALES) {
      expect(getTranslationStage(locale)).toEqual(TranslationStage.Complete);
    }
  });
});
