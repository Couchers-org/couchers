import { styled, Typography } from "@mui/material";
import MessageView from "features/messages/messagelist/MessageView";
import { PublicTrip } from "features/publicTrips/useListPublicTrips";
import { useTranslation } from "i18n";
import { localizeDateRange } from "i18n/datetimes";
import { MESSAGES } from "i18n/namespaces";
import { Message } from "proto/messages_pb";
import { Temporal } from "temporal-polyfill";

// set apart from real messages: outlined, no fill, italic text
const StyledOriginalMessage = styled(MessageView)({
  "& .MuiCard-root": {
    backgroundColor: "transparent",
    borderColor: "var(--mui-palette-grey-400)",
    color: "var(--mui-palette-text-primary)",
  },
  "& .MuiCardContent-root": {
    fontStyle: "italic",
  },
  // own messages normally have white links on a filled bubble
  "& a": {
    color: "var(--mui-palette-primary-main)",
  },
});

/** The traveller's public trip, shown as their first message. It isn't a real message, so it doesn't count as them replying. */
export default function PublicTripOriginalMessage({ trip }: { trip: PublicTrip }) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation(MESSAGES);

  const message = {
    messageId: 0,
    authorUserId: trip.user?.userId,
    text: { text: trip.description },
  } as Message.AsObject;

  return (
    <StyledOriginalMessage
      message={message}
      isDm
      caption={t("host_request_view.public_trip_original_message_with_dates", {
        date_range: localizeDateRange(
          Temporal.PlainDateTime.from(trip.fromDate),
          Temporal.PlainDateTime.from(trip.toDate),
          locale,
          { abbreviate: true },
        ),
      })}
    />
  );
}

const StyledUnavailable = styled(Typography)({
  textAlign: "center",
  fontStyle: "italic",
});

/** In place of the trip when the viewer can't see it any more, e.g. it became same-gender-only. */
export function PublicTripUnavailable() {
  const { t } = useTranslation(MESSAGES);
  return (
    <StyledUnavailable variant="body2" color="textSecondary">
      {t("host_request_view.public_trip_unavailable")}
    </StyledUnavailable>
  );
}
