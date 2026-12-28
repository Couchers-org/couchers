import { useFeatureValue } from "@growthbook/growthbook-react";
import { TravelExplore } from "@mui/icons-material";
import { styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import CardTrack, { useCardTrack } from "components/CardTrack";
import { useTranslation } from "i18n";
import { DASHBOARD, PUBLIC_TRIPS } from "i18n/namespaces";
import Link from "next/link";
import { myPublicTripsRoute } from "routes";

import { CARD_WIDTH, DashboardPublicTripCard, DashboardPublicTripCardSkeleton } from "./DashboardPublicTripCard";
import DashboardSectionHeader from "./DashboardSectionHeader";
import useGetDashboard, { Dashboard } from "./useGetDashboard";

const EmptyStateRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(2),
  padding: "16px 18px",
  border: "1px dashed var(--mui-palette-grey-300)",
  borderRadius: "10px",
  background: "var(--mui-palette-grey-50)",
}));

const selectMyPublicTrips = (dashboard: Dashboard) => dashboard.myPublicTrips?.publicTripsList ?? [];

export default function DashboardMyPublicTrips() {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([DASHBOARD, PUBLIC_TRIPS]);
  const canPost = useFeatureValue("public_trips_posting_enabled", false);
  // the backend only returns upcoming trips still searching for a host
  const { data: activeTrips = [], isLoading, error } = useGetDashboard(selectMyPublicTrips);

  const track = useCardTrack();

  return (
    <section>
      <DashboardSectionHeader
        isBeta
        icon={TravelExplore}
        title={t("dashboard:public_trips.my_trips_header")}
        count={isLoading ? 0 : activeTrips.length}
        action={
          <Link href={myPublicTripsRoute} style={{ textDecoration: "none" }}>
            <Typography
              component="span"
              variant="body2"
              sx={{
                fontWeight: 700,
                color: "var(--mui-palette-primary-main)",
                "&:hover": { textDecoration: "underline" },
              }}
            >
              {t("dashboard:public_trips.manage_link")}
            </Typography>
          </Link>
        }
        {...track.navProps}
      />

      {error && <Alert severity="error">{error.message}</Alert>}

      {isLoading ? (
        <CardTrack cardWidth={CARD_WIDTH}>
          {[0, 1, 2].map((i) => (
            <DashboardPublicTripCardSkeleton key={i} />
          ))}
        </CardTrack>
      ) : activeTrips.length > 0 ? (
        <CardTrack track={track} cardWidth={CARD_WIDTH}>
          {activeTrips.map((trip) => (
            <DashboardPublicTripCard key={trip.tripId} trip={trip} locale={locale} offersCount={trip.offersCount} />
          ))}
        </CardTrack>
      ) : (
        !error && (
          <EmptyStateRow>
            <TravelExplore
              sx={{
                fontSize: 26,
                color: "var(--mui-palette-grey-400)",
                flexShrink: 0,
              }}
            />
            <Typography variant="body2" sx={{ flex: 1, color: "var(--mui-palette-text-secondary)" }}>
              {canPost
                ? t("dashboard:public_trips.empty_description")
                : t("publicTrips:posting.opens_empty_description")}
            </Typography>
          </EmptyStateRow>
        )
      )}
    </section>
  );
}
