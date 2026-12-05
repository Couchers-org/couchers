import { Edit, OpenInNew } from "@mui/icons-material";
import { styled, useMediaQuery } from "@mui/material";
import Alert from "components/Alert";
import Button from "components/Button";
import { useAuthContext } from "features/auth/AuthProvider";
import { SetMutationError } from "features/connections/friends";
import { contentRefs } from "features/contentRefs";
import FriendActions from "features/profile/actions/FriendActions";
import MessageUserButton from "features/profile/actions/MessageUserButton";
import RequestToStayButton from "features/profile/actions/RequestToStayButton";
import UserOverview from "features/profile/view/UserOverview";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import Link from "next/link";
import { useTranslation } from "next-i18next";
import { useState } from "react";
import { connectionsRoute, EditUserTab, routeToEditProfile, routeToUser, UserTab } from "routes";
import { theme } from "theme";

import { useProfileUser } from "../hooks/useProfileUser";
import AdminPanelUserButton from "./AdminPanelUserButton";
import ProfileReportFlagButton from "./ProfileReportFlagButton";

// add friend, report and the moderators' admin link, as small grey buttons in one row
const StyledSecondaryActions = styled("div")(({ theme }) => ({
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  alignItems: "center",
  columnGap: theme.spacing(0.5),
  width: "100%",
  marginTop: theme.spacing(1),
}));

// keeps the moderators' admin icon beside Report if the row has to wrap
const StyledReportGroup = styled("span")({
  display: "inline-flex",
  alignItems: "center",
});

const getEditTab = (tab: UserTab): EditUserTab | undefined => {
  switch (tab) {
    case "about":
    case "home":
      return tab;
    default:
      return undefined;
  }
};

function LoggedInUserActions({ tab, isInSheet }: { tab: UserTab; isInSheet: boolean }) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  const user = useProfileUser();

  if (isInSheet) {
    return (
      <Button
        component={Link}
        color="primary"
        href={routeToUser(user.username)}
        startIcon={<OpenInNew fontSize="small" />}
      >
        {t("profile:open_full_profile")}
      </Button>
    );
  }

  return (
    <>
      <Button
        component={Link}
        color="primary"
        href={routeToEditProfile(getEditTab(tab))}
        startIcon={<Edit fontSize="small" />}
      >
        {t("profile:edit")}
      </Button>
      <Button component={Link} variant="outlined" href={connectionsRoute}>
        {t("profile:my_connections")}
      </Button>
    </>
  );
}

function DefaultActions({
  setIsRequesting,
  setIsMessaging,
  isInSheet,
  setMutationError,
}: {
  setIsRequesting: (value: boolean) => void;
  setIsMessaging: (value: boolean) => void;
  isInSheet: boolean;
  setMutationError: (value: string) => void;
}) {
  const user = useProfileUser();
  // on phones the full profile has these in the bar at the bottom of the screen
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  if (!isInSheet && isMobile) return null;

  return (
    <>
      <RequestToStayButton setIsRequesting={setIsRequesting} />
      <MessageUserButton
        user={user}
        setMutationError={setMutationError}
        setIsMessaging={setIsMessaging}
        variant="outlined"
      />
    </>
  );
}

/** Add friend, report and the moderators' admin link, as small grey buttons under the status lines. */
function SecondaryActions({ setMutationError }: { setMutationError: SetMutationError }) {
  const user = useProfileUser();
  return (
    <StyledSecondaryActions>
      <FriendActions user={user} setMutationError={setMutationError} subtle />
      <StyledReportGroup>
        <ProfileReportFlagButton contentRef={contentRefs.profile(user)} authorUser={user.userId} profileUser={user} />
        <AdminPanelUserButton username={user.username} />
      </StyledReportGroup>
    </StyledSecondaryActions>
  );
}

interface OverviewProps {
  setIsRequesting?: (value: boolean) => void;
  setIsMessaging?: (value: boolean) => void;
  tab: UserTab;
  isInSheet?: boolean;
}

export default function Overview({ setIsRequesting, setIsMessaging, tab, isInSheet = false }: OverviewProps) {
  const currentUserId = useAuthContext().authState.userId;
  const user = useProfileUser();
  const isOwnProfile = user.userId === currentUserId;
  const [mutationError, setMutationError] = useState("");

  return (
    <>
      <UserOverview
        showHostAndMeetAvailability
        isOwnProfile={isOwnProfile}
        borderless={isInSheet}
        secondaryActions={isOwnProfile ? undefined : <SecondaryActions setMutationError={setMutationError} />}
        actions={
          isOwnProfile ? (
            <LoggedInUserActions tab={tab} isInSheet={isInSheet} />
          ) : (
            <DefaultActions
              setIsRequesting={setIsRequesting ?? (() => {})}
              setIsMessaging={setIsMessaging ?? (() => {})}
              isInSheet={isInSheet}
              setMutationError={setMutationError}
            />
          )
        }
      />
      {mutationError && <Alert severity="error">{mutationError}</Alert>}
    </>
  );
}
