import {
  getMuiDateFormat,
  getMuiTimeFormat,
  localizeDateOnly,
  localizeDateTime,
  localizeDayOfWeek,
  localizeDuration,
  localizeMonthName,
  localizeRelativeTime,
  localizeTimeOffset,
  localizeTimeOnly,
  localizeTimeZone,
  localizeYearMonth,
} from "i18n/datetimes";
import { TFunction } from "i18next";
import { Temporal } from "temporal-polyfill";

const janFirst2000 = Temporal.PlainDateTime.from("2000-01-01");

describe("localizeDateTime", () => {
  afterEach(() => {
    // Clean up after tests that mock the system clock.
    jest.useRealTimers();
  });

  it("excludes dates when specified", () => {
    expect(localizeDateTime(janFirst2000, "en")).toContain("2000");
    expect(
      localizeDateTime(janFirst2000, "en", {
        includeDate: false,
      }),
    ).not.toContain("2000");
  });

  it("supports all includeYear modes", () => {
    expect(
      localizeDateTime(janFirst2000, "en", {
        includeYear: true,
      }),
    ).toContain("2000");
    expect(
      localizeDateTime(janFirst2000, "en", {
        includeYear: false,
      }),
    ).not.toContain("2000");

    // includeYear: "auto" depends on the system date
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2001-01-01T00:00:00Z"));
    expect(
      localizeDateTime(janFirst2000, "en", {
        includeYear: "auto",
      }),
    ).toContain("2000");
    expect(
      localizeDateTime(Temporal.PlainDateTime.from("2001-01-01"), "en", {
        includeYear: "auto",
      }),
    ).not.toContain("2001");
  });

  it("honors abbreviated month names", () => {
    expect(localizeDateTime(janFirst2000, "en")).toContain("January");
    expect(
      localizeDateTime(janFirst2000, "en", {
        abbreviate: true,
      }),
    ).not.toContain("uary");
  });

  it("includes the day of week when specified", () => {
    expect(
      localizeDateTime(janFirst2000, "en", {
        includeDayOfWeek: false,
      }),
    ).not.toContain("Sat");
    expect(
      localizeDateTime(janFirst2000, "en", {
        includeDayOfWeek: true,
      }),
    ).toContain("Saturday");
    expect(
      localizeDateTime(janFirst2000, "en", {
        includeDayOfWeek: true,
        abbreviate: true,
      }),
    ).toContain("Sat");
  });

  it("excludes times when specified", () => {
    expect(localizeDateTime(janFirst2000.add({ hours: 11 }), "en")).toContain("11");
    expect(
      localizeDateTime(janFirst2000.add({ hours: 11 }), "en", {
        includeTime: false,
      }),
    ).not.toContain("11");
  });

  it("includes seconds when specified", () => {
    expect(
      localizeDateTime(janFirst2000.add({ seconds: 42 }), "en", {
        includeSeconds: false,
      }),
    ).not.toContain("42");
    expect(
      localizeDateTime(janFirst2000.add({ seconds: 42 }), "en", {
        includeSeconds: true,
      }),
    ).toContain("42");
  });

  it("honors the locale", () => {
    expect(localizeDateTime(janFirst2000, "en")).toContain("January");
    expect(localizeDateTime(janFirst2000, "en-US")).toContain("January");
    expect(localizeDateTime(janFirst2000, "es")).toContain("enero");
    expect(localizeDateTime(janFirst2000, "de")).toContain("Januar");
    expect(localizeDateTime(janFirst2000, "pt-BR")).toContain("janeiro");
    expect(localizeDateTime(janFirst2000, "ca")).toContain("gener");
    expect(localizeDateTime(janFirst2000, "zh-Hans")).toContain("1月");
    expect(localizeDateTime(janFirst2000, "zh-Hant")).toContain("1月");
  });

  it("does not capitalize day/month names by default (assumed mid-sentence)", () => {
    // Spanish weekday + month stay lowercase when the date may be part of a sentence.
    const formatted = localizeDateTime(janFirst2000, "es", {
      includeDayOfWeek: true,
      includeTime: false,
    });
    expect(formatted).toMatch(/^sábado/);
    expect(formatted).toContain("enero");
  });

  it("capitalizes only the first letter when capitalize is set (standalone date)", () => {
    const formatted = localizeDateTime(janFirst2000, "es", {
      includeDayOfWeek: true,
      includeTime: false,
      capitalize: true,
    });
    expect(formatted).toMatch(/^Sábado/);
    // day/month names mid-string are still lowercase
    expect(formatted).toContain("enero");
  });

  it("leaves a non-letter first grapheme unchanged when capitalize is set", () => {
    // Spanish dates without a weekday start with the day number.
    const formatted = localizeDateTime(janFirst2000, "es", {
      includeTime: false,
      capitalize: true,
    });
    expect(formatted).toMatch(/^1 de enero/);
  });
});

describe("localizeDateTime-derived helpers", () => {
  // Sanity check. Testing is otherwise covered by localizeDateTime, which these functions delegate to.
  it("localizeDateOnly", () => {
    expect(localizeDateOnly(janFirst2000.add({ hours: 7 }), "en")).toBe("1 January 2000");
  });

  it("localizeTimeOnly", () => {
    expect(localizeTimeOnly(janFirst2000.add({ hours: 7 }), "en")).toBe("7:00 am");
  });

  // Sanity check. Testing is otherwise covered by localizeDateTime, which these functions delegate to.
  it("localizeYearMonth", () => {
    expect(localizeYearMonth(new Temporal.PlainYearMonth(2000, 2), "en")).toBe("February 2000");
  });

  // Sanity check. Testing is otherwise covered by localizeDateTime, which it delegates to.
  it("localizeMonthName", () => {
    expect(localizeMonthName(2, "en")).toBe("February");
  });
});

describe("localizeDayOfWeek", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("maps ISO days of the week from Monday to Sunday", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((day) => localizeDayOfWeek(day, "en"))).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
  });

  it("honors the locale", () => {
    expect(localizeDayOfWeek(1, "de")).toBe("Montag");
    expect(localizeDayOfWeek(7, "fr")).toBe("dimanche");
  });

  it("abbreviates when specified", () => {
    expect(localizeDayOfWeek(3, "en", { abbreviate: true })).toBe("Wed");
  });

  it("capitalizes when specified", () => {
    expect(localizeDayOfWeek(7, "fr", { capitalize: true })).toBe("Dimanche");
  });

  it("rejects invalid days of the week", () => {
    expect(() => localizeDayOfWeek(0, "en")).toThrow(RangeError);
    expect(() => localizeDayOfWeek(8, "en")).toThrow(RangeError);
  });
});

describe("localizeTimeOffset", () => {
  it("works with positive offsets", () => {
    expect(
      localizeTimeOffset(Temporal.Duration.from({ milliseconds: 1 }), "en", {
        numeric: "always",
      }),
    ).toBe("in 0 seconds");
    expect(localizeTimeOffset(Temporal.Duration.from({ seconds: 1 }), "en")).toBe("in 1 second");
    expect(localizeTimeOffset(Temporal.Duration.from({ seconds: 3 }), "en")).toBe("in 3 seconds");
    expect(localizeTimeOffset(Temporal.Duration.from({ minutes: 1 }), "en")).toBe("in 1 minute");
    expect(localizeTimeOffset(Temporal.Duration.from({ minutes: 3 }), "en")).toBe("in 3 minutes");
    expect(localizeTimeOffset(Temporal.Duration.from({ hours: 1 }), "en")).toBe("in 1 hour");
    expect(localizeTimeOffset(Temporal.Duration.from({ hours: 3 }), "en")).toBe("in 3 hours");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ days: 1 }), "en", {
        numeric: "always",
      }),
    ).toBe("in 1 day");
    expect(localizeTimeOffset(Temporal.Duration.from({ days: 3 }), "en")).toBe("in 3 days");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ weeks: 1 }), "en", {
        numeric: "always",
      }),
    ).toBe("in 1 week");
    expect(localizeTimeOffset(Temporal.Duration.from({ weeks: 3 }), "en")).toBe("in 3 weeks");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ months: 1 }), "en", {
        numeric: "always",
      }),
    ).toBe("in 1 month");
    expect(localizeTimeOffset(Temporal.Duration.from({ months: 3 }), "en")).toBe("in 3 months");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ years: 1 }), "en", {
        numeric: "always",
      }),
    ).toBe("in 1 year");
    expect(localizeTimeOffset(Temporal.Duration.from({ years: 3 }), "en")).toBe("in 3 years");
  });

  it("works with negative offsets", () => {
    expect(localizeTimeOffset(Temporal.Duration.from({ hours: -3 }), "en")).toBe("3 hours ago");
  });

  it("works with other locales", () => {
    expect(localizeTimeOffset(Temporal.Duration.from({ hours: 3 }), "fr")).toBe("dans 3 heures");
    expect(localizeTimeOffset(Temporal.Duration.from({ hours: 3 }), "es")).toBe("dentro de 3 horas");
  });

  it("uses friendly readable forms for date unit deltas of 1", () => {
    expect(
      localizeTimeOffset(Temporal.Duration.from({ days: -1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("yesterday");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ days: 1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("tomorrow");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ weeks: -1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("last week");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ weeks: 1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("next week");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ months: -1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("last month");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ months: 1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("next month");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ years: -1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("last year");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ years: 1 }), "en", {
        numeric: "auto",
      }),
    ).toBe("next year");
  });

  it("honors the smallest unit", () => {
    expect(
      localizeTimeOffset(Temporal.Duration.from({ seconds: 1 }), "en", {
        numeric: "always",
        smallestUnit: "minutes",
      }),
    ).toBe("in 0 minutes");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ minutes: 1 }), "en", {
        smallestUnit: "minutes",
      }),
    ).toBe("in 1 minute");
  });

  it("supports 'less than 1 <unit> ago' forms", () => {
    const mockT = ((key: string): string => key) as TFunction;

    expect(
      localizeTimeOffset(Temporal.Duration.from({ seconds: -1 }), "en", {
        smallestUnit: "minutes",
        t: mockT,
      }),
    ).toBe("global:relative_time.less_than_a_minute_ago");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ minutes: -1 }), "en", {
        smallestUnit: "minutes",
        t: mockT,
      }),
    ).toBe("1 minute ago");
  });

  it("uses the short 'less than' forms when compact", () => {
    const mockT = ((key: string): string => key) as TFunction;

    expect(
      localizeTimeOffset(Temporal.Duration.from({ minutes: -20 }), "en", {
        smallestUnit: "hours",
        compact: true,
        t: mockT,
      }),
    ).toBe("global:relative_time.less_than_one_hour_ago_short");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ seconds: -20 }), "en", {
        smallestUnit: "minutes",
        compact: true,
        t: mockT,
      }),
    ).toBe("global:relative_time.less_than_a_minute_ago_short");
    expect(
      localizeTimeOffset(Temporal.Duration.from({ minutes: -20 }), "en", {
        smallestUnit: "hours",
        t: mockT,
      }),
    ).toBe("global:relative_time.less_than_one_hour_ago");
  });

  it("abbreviates when compact", () => {
    expect(localizeTimeOffset(Temporal.Duration.from({ weeks: -3 }), "en", { compact: true })).toBe("3w ago");
    expect(localizeTimeOffset(Temporal.Duration.from({ weeks: -3 }), "de", { compact: true })).toBe("vor 3 Wo.");
  });

  it("keeps 'ago' when compact where the narrow style would show a minus sign", () => {
    expect(localizeTimeOffset(Temporal.Duration.from({ weeks: -3 }), "fr", { compact: true })).toBe("il y a 3 sem.");
    expect(localizeTimeOffset(Temporal.Duration.from({ weeks: -3 }), "ru", { compact: true })).toBe("3 нед. назад");
  });

  it("supports capitalizing", () => {
    expect(
      localizeTimeOffset(Temporal.Duration.from({ seconds: 1 }), "en", {
        capitalize: true,
      }),
    ).toBe("In 1 second");
  });
});

describe("localizeRelativeTime", () => {
  const instantZero = new Temporal.Instant(0n);
  const nanosecondsPerHour = instantZero.add(Temporal.Duration.from({ hours: 1 })).epochNanoseconds;
  const nanosecondsPerDay = nanosecondsPerHour * 24n;

  it("handles time units", () => {
    expect(localizeRelativeTime(new Temporal.Instant(nanosecondsPerHour * 3n), "en", { relativeTo: instantZero })).toBe(
      "in 3 hours",
    );
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerHour * -3n), "en", { relativeTo: instantZero }),
    ).toBe("3 hours ago");
  });

  it("handles date units", () => {
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 6n), "en", {
        relativeTo: instantZero,
      }),
    ).toBe("in 6 days");
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 7n), "en", {
        numeric: "always",
        relativeTo: instantZero,
      }),
    ).toBe("in 1 week");
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 13n), "en", {
        numeric: "always",
        relativeTo: instantZero,
      }),
    ).toBe("in 1 week");
    expect(localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 14n), "en", { relativeTo: instantZero })).toBe(
      "in 2 weeks",
    );
    expect(localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 29n), "en", { relativeTo: instantZero })).toBe(
      "in 4 weeks",
    );
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 30n), "en", {
        numeric: "always",
        relativeTo: instantZero,
      }),
    ).toBe("in 1 month");
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 364n), "en", { relativeTo: instantZero }),
    ).toBe("in 12 months"); // We approximate months as 30 days
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * 365n), "en", {
        numeric: "always",
        relativeTo: instantZero,
      }),
    ).toBe("in 1 year"); // We approximate years as 365 days
  });

  it("handles date units with negative durations", () => {
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * -13n), "en", {
        numeric: "always",
        relativeTo: instantZero,
      }),
    ).toBe("1 week ago");
    expect(
      localizeRelativeTime(new Temporal.Instant(nanosecondsPerDay * -14n), "en", {
        numeric: "always",
        relativeTo: instantZero,
      }),
    ).toBe("2 weeks ago");
  });
});

describe("localizeDuration", () => {
  it("works with different units", () => {
    expect(localizeDuration(Temporal.Duration.from({ minutes: 3 }), "en")).toBe("3 minutes");
    expect(localizeDuration(Temporal.Duration.from({ hours: 3 }), "en")).toBe("3 hours");
  });

  it("honors the locale", () => {
    expect(localizeDuration(Temporal.Duration.from({ minutes: 3 }), "en")).toBe("3 minutes");
    expect(localizeDuration(Temporal.Duration.from({ minutes: 3 }), "es")).toBe("3 minutos");
  });
});

describe("localizeTimeZone", () => {
  // Use timezones that have no daylight time or the test will produce different results
  // depending on the time of the year.
  it("supports for different time zones", () => {
    expect(localizeTimeZone("Asia/Shanghai", "en")).toBe("China Standard Time");
    expect(localizeTimeZone("America/Mexico_City", "en")).toBe("Central Standard Time");
  });

  it("supports for different languages", () => {
    expect(localizeTimeZone("Asia/Shanghai", "en")).toBe("China Standard Time");
    expect(localizeTimeZone("Asia/Shanghai", "es")).toBe("hora estándar de China");
  });

  it("supports short and long forms", () => {
    expect(localizeTimeZone("Atlantic/Reykjavik", "en", { short: false })).toBe("Greenwich Mean Time");
    expect(localizeTimeZone("Atlantic/Reykjavik", "en", { short: true })).toBe("GMT");
  });

  it("supports for capitalization", () => {
    expect(localizeTimeZone("Asia/Shanghai", "es", { capitalize: false })).toBe("hora estándar de China");
    expect(localizeTimeZone("Asia/Shanghai", "es", { capitalize: true })).toBe("Hora estándar de China");
  });
});

describe("getMuiDateFormat", () => {
  it("works for common locales", () => {
    expect(getMuiDateFormat("en")).toEqual("DD/MM/YYYY");
    expect(getMuiDateFormat("en-US")).toEqual("MM/DD/YYYY");
    expect(getMuiDateFormat("de")).toEqual("DD.MM.YYYY");
    expect(getMuiDateFormat("ja-JP")).toEqual("YYYY/MM/DD");
    expect(getMuiDateFormat("fr-CA")).toEqual("YYYY-MM-DD");
  });

  it("works for generic and specific locales", () => {
    expect(getMuiDateFormat("ja")).toEqual("YYYY/MM/DD");
    expect(getMuiDateFormat("ja-JP")).toEqual("YYYY/MM/DD");
  });

  it("returns a default value for unsupported locales", () => {
    expect(getMuiDateFormat("xx")).toEqual("YYYY-MM-DD");
  });
});

describe("getMuiTimeFormat", () => {
  it("works for common locales", () => {
    expect(getMuiTimeFormat("en")).toEqual("h:mm a");
    expect(getMuiTimeFormat("en-US")).toEqual("h:mm a");
    expect(getMuiTimeFormat("de")).toEqual("HH:mm");
    expect(getMuiTimeFormat("ja-JP")).toEqual("H:mm");
  });

  it("works for generic and specific locales", () => {
    expect(getMuiTimeFormat("ja")).toEqual("H:mm");
    expect(getMuiTimeFormat("ja-JP")).toEqual("H:mm");
  });

  it("returns a default value for unsupported locales", () => {
    expect(getMuiTimeFormat("xx")).toEqual("HH:mm");
  });
});
