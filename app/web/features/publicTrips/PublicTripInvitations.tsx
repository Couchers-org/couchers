import { List, ListItemAvatar, ListItemButton, ListItemText, Skeleton, styled, Typography } from "@mui/material";
import Avatar from "components/Avatar";
import Button from "components/Button";
import { ExpandLessIcon, ExpandMoreIcon } from "components/Icons";
import HostRequestStatusText from "features/messages/requests/HostRequestStatusText";
import { hasUnreadMessages } from "features/messages/utils";
import { useLiteUser } from "features/userQueries/useLiteUsers";
import { useTranslation } from "i18n";
import { localizeDateRange } from "i18n/datetimes";
import { PUBLIC_TRIPS } from "i18n/namespaces";
import Link from "next/link";
import { HostRequest } from "proto/requests_pb";
import { useState } from "react";
import { routeToHostRequest } from "routes";
import { Temporal } from "temporal-polyfill";
import { isLocalDateRangePast, localDateRangeFromProto } from "utils/date";
import { firstName } from "utils/names";

const COLLAPSED_COUNT = 3;

const StyledSection = styled("section")(({ theme }) => ({
  marginTop: theme.spacing(2),
  paddingTop: theme.spacing(1.5),
  borderTop: "1px solid var(--mui-palette-divider)",
}));

const StyledUnreadDot = styled("span")({
  width: 10,
  height: 10,
  borderRadius: "50%",
  flexShrink: 0,
  backgroundColor: "var(--mui-palette-primary-main)",
});

function InvitationRow({ offer }: { offer: HostRequest.AsObject }) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation(PUBLIC_TRIPS);
  const { data: host, isLoading } = useLiteUser(offer.hostUserId);
  const isUnread = hasUnreadMessages(offer);

  return (
    <ListItemButton component={Link} href={routeToHostRequest(offer.hostRequestId)} sx={{ borderRadius: 1, gap: 1 }}>
      <ListItemAvatar sx={{ minWidth: 0 }}>
        <Avatar user={host} isProfileLink={false} />
      </ListItemAvatar>
      <ListItemText
        disableTypography
        primary={
          <Typography variant="body1" sx={{ fontWeight: isUnread ? 700 : 500 }} noWrap>
            {isLoading ? <Skeleton width={100} /> : host?.name}
          </Typography>
        }
        secondary={
          <div>
            <Typography variant="body2" color="textSecondary">
              {t("trip_card.invitation_dates", {
                date_range: localizeDateRange(
                  Temporal.PlainDateTime.from(offer.fromDate),
                  Temporal.PlainDateTime.from(offer.toDate),
                  locale,
                  { abbreviate: true },
                ),
              })}
            </Typography>
            <HostRequestStatusText
              isHost={false}
              isOffer
              requestStatus={offer.status}
              isPast={isLocalDateRangePast(localDateRangeFromProto(offer))}
              otherName={firstName(host?.name)}
            />
          </div>
        }
      />
      {isUnread && <StyledUnreadDot role="img" aria-label={t("trip_card.unread_invitation_icon_a11y")} />}
    </ListItemButton>
  );
}

/** The invitations hosts have sent on one of the viewer's own trips, each opening its conversation. */
export default function PublicTripInvitations({ offers }: { offers: HostRequest.AsObject[] }) {
  const { t } = useTranslation(PUBLIC_TRIPS);
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? offers : offers.slice(0, COLLAPSED_COUNT);

  return (
    <StyledSection>
      <Typography variant="h3" component="h3">
        {t("trip_card.invitations_count", { count: offers.length })}
      </Typography>
      <List disablePadding>
        {shown.map((offer) => (
          <li key={offer.hostRequestId}>
            <InvitationRow offer={offer} />
          </li>
        ))}
      </List>
      {offers.length > COLLAPSED_COUNT && (
        <Button
          variant="text"
          size="small"
          onClick={() => setExpanded(!expanded)}
          endIcon={expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          aria-expanded={expanded}
        >
          {expanded
            ? t("trip_card.show_less_action")
            : t("trip_card.show_all_invitations_button", { count: offers.length })}
        </Button>
      )}
    </StyledSection>
  );
}
