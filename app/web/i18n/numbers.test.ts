import { getUSDSymbol, localizeUSD } from "i18n/numbers";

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
});

describe("getUSDSymbol", () => {
  it("matches the currency shown by localizeUSD", () => {
    expect(getUSDSymbol("en-US")).toBe("$");
    expect(getUSDSymbol("en")).toBe("US$");
    expect(getUSDSymbol("fr")).toBe("$US");
    expect(getUSDSymbol("de")).toBe("USD");
  });
});
