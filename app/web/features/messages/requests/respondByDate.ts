import { Timestamp } from "google-protobuf/google/protobuf/timestamp_pb";
import { localizeDateOnly } from "i18n/datetimes";
import { Temporal } from "temporal-polyfill";
import { timestampToZonedDateTime } from "utils/date";

// Matches the backend's RESPONSE_TIME_EXPECTATION: responding within it counts towards the host's response record,
// which affects how they rank in search.
const RESPONSE_WINDOW = Temporal.Duration.from({ hours: 96 });

/**
 * The date a host should respond to a request by: the day before the response window closes, so that responding any
 * time that day is still in time. Undefined once that day has passed and there's no date left to give.
 */
export function getRespondByDate(created?: Timestamp.AsObject): Temporal.PlainDate | undefined {
  if (!created) return undefined;
  const respondByDate = timestampToZonedDateTime(created, undefined)
    .add(RESPONSE_WINDOW)
    .toPlainDate()
    .subtract({ days: 1 });
  return Temporal.PlainDate.compare(Temporal.Now.plainDateISO(), respondByDate) <= 0 ? respondByDate : undefined;
}

/** A short respond-by date for sentences, e.g. "Dec 11". */
export function localizeRespondByDate(respondByDate: Temporal.PlainDate, locale: string): string {
  return localizeDateOnly(respondByDate, locale, { abbreviate: true, includeYear: "auto" });
}
