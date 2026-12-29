import { Group } from "@mui/icons-material";
import { Box, Chip, Typography } from "@mui/material";
import { eventImagePlaceholderUrl } from "appConstants";
import { contentRefs } from "features/contentRefs";
import FlagButton from "features/FlagButton";
import { useTranslation } from "i18n";
import { localizeDateTimeRange, localizeMonthName } from "i18n/datetimes";
import { COMMUNITIES } from "i18n/namespaces";
import Link from "next/link";
import { Event } from "proto/events_pb";
import { useMemo } from "react";
import { routeToEvent } from "routes";
import { timestampToPlainDateTime } from "utils/date";
import stripMarkdown from "utils/stripMarkdown";

import styles from "./EventCard.module.css";

export const EVENT_CARD_TEST_ID = "event-card";
interface EventCardProps {
  event: Event.AsObject;
  className?: string;
  compact?: boolean;
  row?: boolean;
  createdByMe?: boolean;
}

export default function EventCard({
  event,
  className,
  compact = false,
  row = false,
  createdByMe = false,
}: EventCardProps) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([COMMUNITIES]);

  const start = timestampToPlainDateTime(event.startTime!, event.timezone);
  const dateTimeRangeText = localizeDateTimeRange(
    start,
    timestampToPlainDateTime(event.endTime!, event.timezone),
    locale,
    {
      includeYear: "auto",
      includeDayOfWeek: true,
      abbreviate: true,
      capitalize: true,
    },
  );

  const strippedContent = useMemo(() => stripMarkdown(event.content), [event.content]);

  const eventImageSrc = event.photoUrl || eventImagePlaceholderUrl;

  return (
    <Box
      className={className}
      data-testid={EVENT_CARD_TEST_ID}
      sx={{ position: "relative", minWidth: 0, opacity: event.isCancelled ? 0.7 : 1 }}
    >
      <Link className={row ? styles.eventRow : styles.eventCard} href={routeToEvent(event.eventId, event.slug)}>
        <div className={styles.photoCover}>
          <img
            src={eventImageSrc}
            loading="lazy"
            alt=""
            style={
              event.photoUrl
                ? undefined
                : {
                    filter: `hue-rotate(${(event.eventId % 5) * 55}deg)`,
                    transform: event.eventId % 2 ? "scaleX(-1)" : undefined,
                  }
            }
          />
          <div className={styles.calendarBadge} aria-hidden="true">
            <b>{localizeMonthName(start.month, locale, { abbreviate: true, capitalize: true })}</b>
            <span>{start.day}</span>
          </div>
        </div>
        <div className={styles.eventCopy}>
          <small>{dateTimeRangeText}</small>
          <Typography variant="h3">{event.title}</Typography>
          <div className={styles.details}>
            <div className={styles.place}>{event.location?.address}</div>
            <span>
              <Group fontSize="small" />
              {event.goingCount}
            </span>
          </div>
          {createdByMe && <Chip size="small" label={t("communities:created_by_me")} />}
          {event.isCancelled && <Chip color="error" size="small" label={t("communities:cancelled")} />}
          {!compact && (
            <>
              <div className={styles.more}>{strippedContent}</div>
              {event.thread && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {t("communities:comments_count", { count: event.thread?.numResponses })}
                </Typography>
              )}
            </>
          )}
        </div>
      </Link>
      {!compact && (
        <Box
          sx={{
            position: "absolute",
            top: row ? 0 : 1.5,
            insetInlineEnd: row ? 0 : 1.5,
            bgcolor: "background.paper",
            borderRadius: "50%",
            "& svg": { fontSize: 16 },
          }}
        >
          <FlagButton contentRef={contentRefs.event(event)} authorUser={event.creatorUserId} />
        </Box>
      )}
    </Box>
  );
}
