import { Temporal } from "temporal-polyfill";
import {
  approxDateDuration,
  approxTimeDuration,
  endOfDay,
  isLocalDateRangePast,
  localDateRangeEndInstant,
  localDateRangeFromProto,
  localDateRangeStartInstant,
  maxPlainDate,
  minPlainDate,
  startOfDay,
} from "utils/date";

describe("approxTimeDuration", () => {
  it("converts years, months, weeks and days to hours", () => {
    expect(approxTimeDuration(Temporal.Duration.from({ years: 1, months: 2, weeks: 3, days: 4 })).hours).toBe(
      (365 * 1 + 30 * 2 + 7 * 3 + 1 * 4) * 24,
    );
  });
});

describe("approxDateDuration", () => {
  it("converts hours to days, weeks, months and years", () => {
    expect(
      approxDateDuration(
        Temporal.Duration.from({
          hours: (365 * 1 + 30 * 2 + 7 * 3 + 1 * 4) * 24,
        }),
      ).toString(),
    ).toBe("P1Y2M3W4D");
  });
});

describe("startOfDay", () => {
  it("is midnight in the given timezone", () => {
    expect(startOfDay(Temporal.PlainDate.from("2021-01-10"), "Etc/UTC").toString()).toBe("2021-01-10T00:00:00Z");
    // EST (UTC-5)
    expect(startOfDay(Temporal.PlainDate.from("2021-01-10"), "America/New_York").toString()).toBe(
      "2021-01-10T05:00:00Z",
    );
    // EDT (UTC-4)
    expect(startOfDay(Temporal.PlainDate.from("2021-07-10"), "America/New_York").toString()).toBe(
      "2021-07-10T04:00:00Z",
    );
  });
});

describe("endOfDay", () => {
  it("is midnight at the start of the next day in the given timezone", () => {
    expect(endOfDay(Temporal.PlainDate.from("2021-01-10"), "Etc/UTC").toString()).toBe("2021-01-11T00:00:00Z");
    expect(endOfDay(Temporal.PlainDate.from("2021-01-10"), "America/New_York").toString()).toBe("2021-01-11T05:00:00Z");
  });

  it("uses the offset in effect at the end of the day", () => {
    // New York springs forward from EST to EDT during 2021-03-14.
    expect(endOfDay(Temporal.PlainDate.from("2021-03-13"), "America/New_York").toString()).toBe("2021-03-14T05:00:00Z");
    expect(endOfDay(Temporal.PlainDate.from("2021-03-14"), "America/New_York").toString()).toBe("2021-03-15T04:00:00Z");
  });
});

describe("local date ranges", () => {
  const range = (timezone: string) =>
    localDateRangeFromProto({ fromDate: "2000-01-01", toDate: "2000-01-01", timezone });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("starts at the start of the first date and ends at the end of the last date, in the range's timezone", () => {
    expect(localDateRangeStartInstant(range("America/New_York")).toString()).toBe("2000-01-01T05:00:00Z");
    expect(localDateRangeEndInstant(range("America/New_York")).toString()).toBe("2000-01-02T05:00:00Z");
  });

  it("is past once the end of the last date has passed in the range's timezone", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2000-01-02T02:00:00Z"));
    // It is already 2000-01-02 in UTC, but still 2000-01-01 in New York (UTC-5).
    expect(isLocalDateRangePast(range("Etc/UTC"))).toBe(true);
    expect(isLocalDateRangePast(range("America/New_York"))).toBe(false);
  });
});

describe("minPlainDate/maxPlainDate", () => {
  const dec31 = Temporal.PlainDate.from("1999-12-31");
  const jan1 = Temporal.PlainDate.from("2000-01-01");
  const jan2 = Temporal.PlainDate.from("2000-01-02");

  it("returns the earliest/latest date", () => {
    expect(minPlainDate(jan1, dec31, jan2)).toBe(dec31);
    expect(maxPlainDate(jan1, jan2, dec31)).toBe(jan2);
    expect(minPlainDate(jan1)).toBe(jan1);
    expect(maxPlainDate(jan1)).toBe(jan1);
  });
});
