import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import Button from "components/Button";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import { AddIcon, CouchIcon } from "components/Icons";
import ProfileIncompleteDialog from "components/ProfileIncompleteDialog/ProfileIncompleteDialog";
import { useAuthContext } from "features/auth/AuthProvider";
import useAccountInfo from "features/auth/useAccountInfo";
import { SectionTitle } from "features/communities/CommunityPage";
import { useTranslation } from "i18n";
import { DASHBOARD, PUBLIC_TRIPS } from "i18n/namespaces";
import Link from "next/link";
import { Community } from "proto/communities_pb";
import { PublicTripStatus } from "proto/public_trips_pb";
import { useState } from "react";
import { myPublicTripsRoute } from "routes";

import PublicTripCard from "./PublicTripCard";
import PublicTripDialog from "./PublicTripDialog";
import { useListPublicTrips, useListPublicTripsByUser } from "./useListPublicTrips";

const TripsList = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(2),
}));

const ActionsRow = styled("div")(({ theme }) => ({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: theme.spacing(1),
  marginBlock: theme.spacing(2),
}));

const PaginationRow = styled("div")(({ theme }) => ({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  marginTop: theme.spacing(2),
}));

export default function PublicTripsSection({ community }: { community: Community.AsObject }) {
  const { t } = useTranslation([PUBLIC_TRIPS, DASHBOARD]);
  // Stack of page tokens visited so far. First entry is "" (the initial page).
  const [tokens, setTokens] = useState<string[]>([""]);
  const [showIncompleteDialog, setShowIncompleteDialog] = useState(false);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const { data: accountInfo } = useAccountInfo();
  const { authState } = useAuthContext();

  const pageIndex = tokens.length - 1;
  const currentToken = tokens[pageIndex];
  const { data, error, isLoading } = useListPublicTrips(community.communityId, currentToken);

  // the viewer's own upcoming trips here are pinned above everyone else's
  const { data: myTripsData } = useListPublicTripsByUser({ userId: authState.userId ?? 0, pageToken: "" });
  const myTrips = myTripsData?.publicTripsList ?? [];
  const myTripsHere = myTrips.filter(
    (trip) =>
      trip.communityId === community.communityId &&
      trip.status === PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
  );
  const myTripIdsHere = new Set(myTripsHere.map((trip) => trip.tripId));

  const handleCreateClick = () => {
    if (!accountInfo?.profileComplete) {
      setShowIncompleteDialog(true);
    } else {
      setShowCreateDialog(true);
    }
  };

  const goNext = () => {
    if (data?.nextPageToken) {
      setTokens([...tokens, data.nextPageToken]);
    }
  };

  const goPrev = () => {
    if (pageIndex > 0) {
      setTokens(tokens.slice(0, -1));
    }
  };

  const trips = [
    ...(pageIndex === 0 ? myTripsHere : []),
    ...(data?.publicTripsList ?? []).filter((trip) => !myTripIdsHere.has(trip.tripId)),
  ];
  const hasResults = trips.length > 0;

  return (
    <>
      {showIncompleteDialog && (
        <ProfileIncompleteDialog
          open
          onClose={() => setShowIncompleteDialog(false)}
          attempted_action="create_public_trip"
        />
      )}
      <PublicTripDialog
        mode="create"
        open={showCreateDialog}
        onClose={() => setShowCreateDialog(false)}
        communityId={community.communityId}
        communityName={community.name}
      />
      <SectionTitle icon={<CouchIcon />} isBeta>
        {t("publicTrips:heading")}
      </SectionTitle>
      <ActionsRow>
        <Button startIcon={<AddIcon />} onClick={handleCreateClick}>
          {t("publicTrips:create_trip_button")}
        </Button>
        {myTrips.length > 0 && (
          <Button variant="outlined" component={Link} href={myPublicTripsRoute}>
            {t("publicTrips:view_my_trips_button")}
          </Button>
        )}
      </ActionsRow>
      <Typography variant="body1" sx={{ mb: 2 }}>
        {t("publicTrips:community_section.intro")}
      </Typography>
      {error && <Alert severity="error">{error.message}</Alert>}
      {isLoading ? (
        <CenteredSpinner />
      ) : !hasResults && pageIndex === 0 ? (
        <Typography variant="body1">{t("publicTrips:trip_list.empty_placeholder")}</Typography>
      ) : (
        <>
          <TripsList>
            {trips.map((trip) => (
              <PublicTripCard
                key={trip.tripId}
                id={`trip-${trip.tripId}`}
                trip={trip}
                ownerView={trip.user?.userId === authState.userId}
              />
            ))}
          </TripsList>
          {(pageIndex > 0 || data?.nextPageToken) && (
            <PaginationRow>
              <Button onClick={goPrev} disabled={pageIndex === 0} startIcon={<ChevronLeftIcon />}>
                {t("publicTrips:trip_list.pagination.previous_button")}
              </Button>
              <Typography variant="body2">
                {t("publicTrips:trip_list.pagination.page_indicator", {
                  current: pageIndex + 1,
                })}
              </Typography>
              <Button onClick={goNext} disabled={!data?.nextPageToken} endIcon={<ChevronRightIcon />}>
                {t("publicTrips:trip_list.pagination.next_button")}
              </Button>
            </PaginationRow>
          )}
        </>
      )}
    </>
  );
}
