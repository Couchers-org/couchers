import { Typography, TypographyProps } from "@mui/material";
import { useTranslation } from "i18n";
import { localizeDateOnly, localizeDayOfWeek } from "i18n/datetimes";
import { COMMUNITIES } from "i18n/namespaces";
import { EventRecurrence } from "proto/events_pb";
import { Temporal } from "temporal-polyfill";

export default function EventRecurrenceText({
  recurrence,
  ...props
}: { recurrence: EventRecurrence.AsObject } & TypographyProps) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([COMMUNITIES]);

  const weekly = recurrence.weekly;
  if (!weekly) {
    return null;
  }

  const weekday = localizeDayOfWeek(weekly.dayOfWeek, locale);
  const date = localizeDateOnly(Temporal.PlainDate.from(recurrence.endsOnDate), locale);

  return (
    <Typography variant="body1" {...props}>
      {weekly.weeklyInterval === 2
        ? t("communities:event_recurrence.repeats_biweekly", { weekday, date })
        : t("communities:event_recurrence.repeats_weekly", { weekday, date })}
    </Typography>
  );
}
