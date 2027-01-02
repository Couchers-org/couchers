import { getShortUSDSymbol, localizeUSD } from "i18n/numbers";

describe("localizeUSD", () => {
  it("uses a bare dollar sign only in the US", () => {
    expect(localizeUSD(99.99, "en-US")).toBe("$99.99");
  });

  it("uses the symbol where it says which dollar it is", () => {
    // our "en" is international English
    expect(localizeUSD(99.99, "en")).toBe("US$99.99");
    expect(localizeUSD(99.99, "fr")).toBe("99,99\u00a0$US");
    expect(localizeUSD(99.99, "es")).toBe("99,99\u00a0US$");
  });

  it("uses the code where the symbol would be a bare dollar sign", () => {
    expect(localizeUSD(99.99, "de")).toBe("99,99\u00a0USD");
    expect(localizeUSD(99.99, "ja")).toBe("USD\u00a099.99");
  });

  it("shows cents only when present", () => {
    expect(localizeUSD(1, "en-US")).toBe("$1");
    expect(localizeUSD(1.1, "en-US")).toBe("$1.10");
    expect(localizeUSD(1.11, "en-US")).toBe("$1.11");
  });

  it("uses only the currency sign with symbolOnly, on the side each language expects", () => {
    expect(localizeUSD(50, "en", { symbolOnly: true })).toBe("$50");
    expect(localizeUSD(50, "en-US", { symbolOnly: true })).toBe("$50");
    expect(localizeUSD(50, "fr", { symbolOnly: true })).toBe("50\u00a0$");
    expect(localizeUSD(50, "de", { symbolOnly: true })).toBe("50\u00a0$");
  });
});

describe("getShortUSDSymbol", () => {
  it("matches the sign and side used by localizeUSD with symbolOnly", () => {
    expect(getShortUSDSymbol("en")).toEqual({ symbol: "$", position: "before" });
    expect(getShortUSDSymbol("en-US")).toEqual({ symbol: "$", position: "before" });
    expect(getShortUSDSymbol("fr")).toEqual({ symbol: "$", position: "after" });
    expect(getShortUSDSymbol("de")).toEqual({ symbol: "$", position: "after" });
  });
});
