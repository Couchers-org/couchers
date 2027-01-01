import { Temporal } from "temporal-polyfill";
import { dateRangeStartInstant, hasDateRangeEnded, ZonedDateRange } from "utils/date";

export type WhenHappening = "future" | "soon" | "now" | "past";

/** How long before the start of the period do we report it as happening "soon". */
const SOON_DURATION = Temporal.Duration.from({ hours: 48 });

/**
 * Classifies whether a date range (e.g. a stay or trip) is in the future, soon, now, or past relative to the current time.
 * Avoid "today" because it's ambiguous across timezones.
 */
export function classifyWhenHappening(range: ZonedDateRange): WhenHappening {
  const now = Temporal.Now.instant();
  const start = dateRangeStartInstant(range);

  if (hasDateRangeEnded(range, now)) return "past";
  if (Temporal.Instant.compare(now, start) >= 0) return "now";
  if (Temporal.Instant.compare(start, now.add(SOON_DURATION)) <= 0) return "soon";
  return "future";
}
