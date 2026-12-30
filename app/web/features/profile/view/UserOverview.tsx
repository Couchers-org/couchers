import { LinkOutlined } from "@mui/icons-material";
import { Card, CardActions, styled, Tooltip, Typography } from "@mui/material";
import Avatar from "components/Avatar";
import BarWithHelp from "components/Bar/BarWithHelp";
import CopyButton from "components/CopyButton";
import Divider from "components/Divider";
import { CoffeeIcon, GlobeIcon, LocationIcon } from "components/Icons";
import IconText from "components/IconText";
import StrongVerificationBadge from "components/StrongVerificationBadge";
import StyledLink from "components/StyledLink";
import { useLogEvent } from "features/analytics/hooks";
import { hostingStatusLabels, meetupStatusLabels } from "features/profile/constants";
import { useTranslation } from "i18n";
import { localizeTimeOnly, localizeTimeZone } from "i18n/datetimes";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import Link from "next/link";
import { HostingStatus, MeetupStatus } from "proto/api_pb";
import React from "react";
import { routeToEditProfile, routeToUser } from "routes";
import { Temporal } from "temporal-polyfill";

import { useLanguages } from "../hooks/useLanguages";
import { useProfileUser } from "../hooks/useProfileUser";
import { Badges } from "./Badges";
import { Portrait } from "./Portrait";
import ProfileStats from "./ProfileStats";
import { ResponseRateLabel } from "./userLabels";

const StyledCard = styled(Card)(({ theme }) => ({
  minWidth: 0,
  position: "relative",
  borderRadius: 26,
  padding: theme.spacing(4, 3, 3),
  [theme.breakpoints.down("md")]: {
    padding: theme.spacing(2),
    "& .MuiCardActions-root": { padding: 0 },
    "& .MuiDivider-root": { marginBlock: theme.spacing(1) },
  },
}));

const Identity = styled("div")(({ theme }) => ({
  [theme.breakpoints.down("md")]: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 34%) minmax(0,1fr)",
    gap: theme.spacing(2),
    alignItems: "center",
    "& h1": { justifyContent: "flex-start", textAlign: "start", paddingInlineEnd: theme.spacing(3), lineHeight: 1.2 },
    "& p": { textAlign: "start", fontSize: ".875rem" },
    "& span": { overflowWrap: "anywhere" },
  },
}));

const Availability = styled("div")(({ theme }) => ({
  position: "relative",
  pointerEvents: "none",
  maxWidth: "100%",
  overflowWrap: "anywhere",
  [theme.breakpoints.down("md")]: { fontSize: ".75rem", padding: theme.spacing(0.5, 0.75), textAlign: "center" },
  marginInline: "auto",
  marginTop: theme.spacing(-1.5),
  width: "fit-content",
  padding: theme.spacing(0.5, 1.5),
  textAlign: "center",
  borderRadius: 24,
  fontSize: ".875rem",
  fontWeight: 500,
  color: "var(--mui-palette-text-secondary)",
  backgroundColor: "var(--mui-palette-grey-100)",
  "&[data-accepting=true]": {
    backgroundColor: "color-mix(in srgb,var(--mui-palette-success-main) 12%,var(--mui-palette-background-paper))",
    color: "var(--mui-palette-success-main)",
  },
}));

const StyledWrapper = styled("div")(({ theme }) => ({
  marginTop: theme.spacing(2),
  marginBottom: theme.spacing(1.5),
  "& h1": {
    textAlign: "center",
    marginBottom: theme.spacing(0.5),
  },
}));

const StyledIntro = styled(Typography)(({ theme }) => ({
  display: "flex",
  justifyContent: "center",
  wordBreak: "break-word",
  overflowWrap: "break-word",
  textAlign: "center",
  marginBottom: theme.spacing(1),
}));

const StyledCardActions = styled(CardActions)(({ theme }) => ({
  flexDirection: "column",
  justifyContent: "center",
  alignItems: "stretch",
  gap: theme.spacing(0.2),
  padding: theme.spacing(0.5),
  "&.MuiCardActions-root > *": {
    marginLeft: 0,
    marginRight: 0,
    marginTop: theme.spacing(0.5),
    marginBottom: theme.spacing(0.5),
  },
}));

const StyledSubtleLine = styled("div")(({ theme }) => ({
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  alignItems: "center",
  gap: theme.spacing(0.5),
  marginBottom: theme.spacing(1),
  [theme.breakpoints.down("md")]: { justifyContent: "start" },
  color: "var(--mui-palette-text-secondary)",
}));

const StyledInfo = styled("div")(({ theme }) => ({
  marginTop: theme.spacing(0.5),
}));

type UserOverviewProps = {
  showHostAndMeetAvailability: boolean;
  actions?: React.ReactNode;
  isOwnProfile?: boolean;
  isAvatarProfileLink?: boolean;
};

// @todo: move this into /components and decouple it from features/profile because it's used
//        from the dashboard as well
export default function UserOverview({
  showHostAndMeetAvailability,
  actions,
  isOwnProfile = false,
  isAvatarProfileLink = true,
}: UserOverviewProps) {
  const { t, i18n } = useTranslation([GLOBAL, PROFILE]);
  const logEvent = useLogEvent();
  const user = useProfileUser();
  const { languages } = useLanguages();

  const shouldMakeAvatarClickable = isOwnProfile && !user.avatarUrl;
  const localTime = user.timezone
    ? localizeTimeOnly(Temporal.Now.plainDateTimeISO(user.timezone), i18n.language)
    : null;

  return (
    <StyledCard>
      <Identity>
        <div>
          <Portrait>
            {shouldMakeAvatarClickable ? (
              <Tooltip title={t("profile:click_to_add_photo")} arrow placement="top">
                <Link href={`${routeToEditProfile()}#gallery`}>
                  <Avatar user={user} highRes grow isProfileLink={false} />
                </Link>
              </Tooltip>
            ) : (
              <Avatar user={user} highRes grow isProfileLink={isAvatarProfileLink} />
            )}
          </Portrait>
          {showHostAndMeetAvailability && (
            <Availability data-accepting={user.hostingStatus === HostingStatus.HOSTING_STATUS_CAN_HOST}>
              {hostingStatusLabels(t)[user.hostingStatus || HostingStatus.HOSTING_STATUS_UNKNOWN]}
            </Availability>
          )}
        </div>
        <StyledWrapper>
          <StyledIntro variant="h1" sx={{ gap: 0.5, fontSize: "1.625rem", alignItems: "center" }}>
            {user.name}
            {user.hasStrongVerification && <StrongVerificationBadge />}
          </StyledIntro>
          {user.city && (
            // inline, not flex, so the pin stays beside the city when a long city wraps
            <Typography
              sx={{
                textAlign: { xs: "start", md: "center" },
                textWrap: "balance",
                overflowWrap: "break-word",
                marginBottom: 0.5,
              }}
            >
              <LocationIcon color="primary" sx={{ fontSize: "1em", verticalAlign: "-0.125em", marginInlineEnd: 0.5 }} />
              {user.city}
            </Typography>
          )}
          <StyledSubtleLine>
            <Typography
              variant="body2"
              component="span"
              sx={{
                display: "inline-flex",
                maxWidth: "100%",
                alignItems: "center",
                gap: 0.25,
                // tighter than the default icon button so the link icon sits right by the username
                "& .MuiIconButton-root": { padding: "2px" },
                "& svg": { display: "block" },
              }}
            >
              <StyledLink
                href={routeToUser(user.username)}
                sx={{ lineHeight: 1.3, overflowWrap: "anywhere", minWidth: 0 }}
              >
                @{user.username}
              </StyledLink>
              <CopyButton
                text={`${typeof window !== "undefined" ? window.location.origin : ""}${routeToUser(user.username)}`}
                label={t("profile:copy_profile_link.button_a11y")}
                icon={<LinkOutlined sx={{ fontSize: 16 }} />}
                onCopy={(succeeded) =>
                  logEvent("profile.link_copied", { user_id: user.userId, is_own_profile: isOwnProfile, succeeded })
                }
              />
            </Typography>
            {localTime && (
              <>
                <Typography variant="body2" component="span" aria-hidden>
                  ·
                </Typography>
                <Tooltip
                  title={localizeTimeZone(user.timezone, i18n.language, { short: false, capitalize: true })}
                  placement="top"
                  arrow
                >
                  <Typography variant="body2" component="span">
                    {t("profile:overview_local_time", { time: localTime })}
                  </Typography>
                </Tooltip>
              </>
            )}
          </StyledSubtleLine>
        </StyledWrapper>
      </Identity>
      <ProfileStats user={user} />
      <Badges user={user} />

      {actions && <StyledCardActions>{actions}</StyledCardActions>}

      {Boolean(showHostAndMeetAvailability || actions) && <Divider spacing={2} />}
      <div style={{ display: "flex", flexWrap: "wrap", columnGap: 16 }}>
        {languages && user.languageAbilitiesList.length > 0 && (
          <IconText
            icon={GlobeIcon}
            iconColor="primary"
            text={user.languageAbilitiesList.map((a) => languages[a.code]).join(", ")}
          />
        )}
        {showHostAndMeetAvailability && (
          <IconText
            icon={CoffeeIcon}
            iconColor="primary"
            text={meetupStatusLabels(t)[user.meetupStatus || MeetupStatus.MEETUP_STATUS_UNKNOWN]}
          />
        )}
      </div>
      {process.env.NEXT_PUBLIC_IS_VERIFICATION_ENABLED && (
        <>
          <BarWithHelp
            value={user.communityStanding || 0}
            label={t("global:community_standing")}
            description={t("global:community_standing_description")}
          />
          <BarWithHelp
            value={user.verification || 0}
            label={t("global:verification_score")}
            description={t("global:verification_score_description")}
          />
        </>
      )}
      <StyledInfo>
        <ResponseRateLabel user={user} />
      </StyledInfo>
    </StyledCard>
  );
}
