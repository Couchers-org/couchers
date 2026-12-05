import { styled } from "@mui/material";
import { CouchIcon, LocationIcon } from "components/Icons";
import { BOTTOM_NAV_BASE_HEIGHT } from "components/Navigation/constants";
import Snackbar from "components/Snackbar";
import MessageUserButton from "features/profile/actions/MessageUserButton";
import RequestToStayButton from "features/profile/actions/RequestToStayButton";
import { hostingStatusLabels, meetupStatusLabels } from "features/profile/constants";
import { useProfileUser } from "features/profile/hooks/useProfileUser";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { HostingStatus, MeetupStatus } from "proto/api_pb";
import { useState } from "react";
import { useIsNativeEmbed } from "utils/nativeLink";

// the bar's height, so the page can leave room for it
export const PROFILE_ACTION_BAR_HEIGHT = 64;

const StyledBar = styled("div", {
  shouldForwardProp: (prop) => prop !== "isNativeEmbed",
})<{ isNativeEmbed: boolean }>(({ theme, isNativeEmbed }) => ({
  position: "fixed",
  left: 0,
  right: 0,
  // above the bottom navigation (the app has its own, outside the page) and the cookie banner while it's showing
  bottom: isNativeEmbed
    ? "var(--cookie-banner-height, 0px)"
    : `calc(${BOTTOM_NAV_BASE_HEIGHT}px + env(safe-area-inset-bottom, 0px) + var(--cookie-banner-height, 0px))`,
  zIndex: theme.zIndex.appBar,
  minHeight: PROFILE_ACTION_BAR_HEIGHT,
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
  padding: theme.spacing(1, 2),
  backgroundColor: "var(--mui-palette-background-paper)",
  borderTop: "1px solid var(--mui-palette-divider)",
}));

// hosting and meetup status, one per line; a longer translation wraps rather than being cut short
// 14px, as in the design (the theme's body2 is 12px)
const StyledStatuses = styled("div")({
  flex: 1,
  minWidth: 0,
  fontSize: "0.875rem",
  lineHeight: 1.45,
  fontWeight: 700,
  "& svg": { fontSize: 18 },
});

const StyledStatus = styled("div")(({ theme }) => ({
  display: "flex",
  // icons flush left, in a fixed slot, so both labels line up
  justifyContent: "flex-start",
  textAlign: "left",
  gap: theme.spacing(0.5),
  "& svg": { flexShrink: 0, width: 18 },
  // the icon stays level with the first line when a long status wraps
  alignItems: "flex-start",
}));

/** On phones, someone's profile keeps Message and Request to stay at the bottom of the screen. */
export default function ProfileActionBar({
  setIsRequesting,
  setIsMessaging,
}: {
  setIsRequesting: (value: boolean) => void;
  setIsMessaging: (value: boolean) => void;
}) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  const user = useProfileUser();
  const isNativeEmbed = useIsNativeEmbed();
  const [mutationError, setMutationError] = useState("");

  return (
    <StyledBar isNativeEmbed={isNativeEmbed}>
      {mutationError && <Snackbar severity="error">{mutationError}</Snackbar>}
      <StyledStatuses>
        <StyledStatus>
          <CouchIcon color="primary" fontSize="small" />
          <span>{hostingStatusLabels(t)[user.hostingStatus || HostingStatus.HOSTING_STATUS_UNKNOWN]}</span>
        </StyledStatus>
        <StyledStatus>
          <LocationIcon color="primary" fontSize="small" />
          <span>{meetupStatusLabels(t)[user.meetupStatus || MeetupStatus.MEETUP_STATUS_UNKNOWN]}</span>
        </StyledStatus>
      </StyledStatuses>
      <MessageUserButton
        user={user}
        setMutationError={setMutationError}
        setIsMessaging={setIsMessaging}
        variant="icon"
      />
      <RequestToStayButton setIsRequesting={setIsRequesting} sx={{ whiteSpace: "nowrap" }} />
    </StyledBar>
  );
}
