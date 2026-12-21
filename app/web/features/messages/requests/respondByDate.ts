import { Timestamp } from "google-protobuf/google/protobuf/timestamp_pb";
import { localizeDateOnly } from "i18n/datetimes";
import { Temporal } from "temporal-polyfill";
import { timestampToZonedDateTime } from "utils/date";

/**
 * The date a host should respond to a request by: the day before the backend's response deadline, so that responding
 * any time that day is still in time. Undefined once that day has passed and there's no date left to give.
 */
export function getRespondByDate(responseDeadline?: Timestamp.AsObject): Temporal.PlainDate | undefined {
  if (!responseDeadline) return undefined;
  const respondByDate = timestampToZonedDateTime(responseDeadline, undefined).toPlainDate().subtract({ days: 1 });
  return Temporal.PlainDate.compare(Temporal.Now.plainDateISO(), respondByDate) <= 0 ? respondByDate : undefined;
}

/** How many days the host has to respond, from when the request was sent until the backend's deadline. */
export function getResponseWindowDays(
  created?: Timestamp.AsObject,
  responseDeadline?: Timestamp.AsObject,
): number | undefined {
  if (!created || !responseDeadline) return undefined;
  return Math.round((responseDeadline.seconds - created.seconds) / (24 * 60 * 60));
}

/** A short respond-by date for sentences, e.g. "Dec 11". */
export function localizeRespondByDate(respondByDate: Temporal.PlainDate, locale: string): string {
  return localizeDateOnly(respondByDate, locale, { abbreviate: true, includeYear: "auto" });
}
