import { ChevronLeft, ChevronRight } from "@mui/icons-material";
import { Chip, Skeleton, styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import Button from "components/Button";
import HeaderButton from "components/HeaderButton";
import HtmlMeta from "components/HtmlMeta";
import { BackIcon } from "components/Icons";
import { useAuthContext } from "features/auth/AuthProvider";
import { useTranslation } from "i18n";
import { COMMUNITIES, DASHBOARD, PUBLIC_TRIPS } from "i18n/namespaces";
import Link from "next/link";
import { useRouter } from "next/router";
import { PublicTripStatus } from "proto/public_trips_pb";
import { useEffect, useMemo, useState } from "react";
import { communitiesRoute, publicTripAnchorId } from "routes";
import dayjs from "utils/dayjs";

import FeatureBadge from "../../components/FeatureBadge";
import PublicTripCard from "./PublicTripCard";
import { useListPublicTripsByUser } from "./useListPublicTrips";
import useMyPublicTripOffers from "./useMyPublicTripOffers";

type TripFilter = "all" | "active" | "past" | "closed";

const PageWrapper = styled("div")(({ theme }) => ({
  padding: theme.spacing(3),
  maxWidth: "52rem",
  width: "100%",
  marginInline: "auto",
  flex: 1,
  display: "flex",
  flexDirection: "column",
  [theme.breakpoints.down("sm")]: {
    paddingInline: theme.spacing(1.5),
  },
}));

const EmptyState = styled("div")(({ theme }) => ({
  padding: theme.spacing(4),
  textAlign: "center",
  color: "var(--mui-palette-text-secondary)",
}));

const TripsList = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(2),
}));

const PaginationRow = styled("div")(({ theme }) => ({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  marginTop: theme.spacing(2),
}));

const TitleRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const FilterRow = styled("div")(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(1),
  flexWrap: "wrap",
  marginBottom: theme.spacing(2),
}));

const StyledBackButton = styled(HeaderButton)(({ theme }) => ({
  width: "3.125rem",
  height: "3.125rem",
  [theme.breakpoints.down("sm")]: {
    width: "2.25rem",
    height: "2.25rem",
  },
}));

export default function MyPublicTripsPage() {
  const { t } = useTranslation([PUBLIC_TRIPS, COMMUNITIES, DASHBOARD]);
  const { authState } = useAuthContext();
  const userId = authState.userId;
  const router = useRouter();

  // Stack of page tokens visited so far. First entry is "" (the initial page).
  const [tokens, setTokens] = useState<string[]>([""]);
  const [filter, setFilter] = useState<TripFilter>("all");
  const pageIndex = tokens.length - 1;
  const currentToken = tokens[pageIndex];

  const { offersByTrip, error: offersError } = useMyPublicTripOffers(!!userId);

  const { data, error, isLoading } = useListPublicTripsByUser({
    userId: userId ?? 0,
    pageToken: currentToken,
    ascending: true,
    includePast: true,
  });

  const filteredTrips = useMemo(() => {
    const trips = data?.publicTripsList ?? [];
    const startOfToday = dayjs().startOf("day");
    return trips.filter((trip) => {
      const isClosed = trip.status === PublicTripStatus.PUBLIC_TRIP_STATUS_CLOSED;
      const isPast = dayjs(trip.toDate).isBefore(startOfToday);
      switch (filter) {
        case "active":
          return !isClosed && !isPast;
        case "past":
          return isPast;
        case "closed":
          return isClosed;
        case "all":
        default:
          return !isPast;
      }
    });
  }, [data?.publicTripsList, filter]);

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

  const trips = data?.publicTripsList ?? [];
  const hasResults = trips.length > 0;

  useEffect(() => {
    if (isLoading) return;
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const el = document.getElementById(hash);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [isLoading]);

  const filters: { value: TripFilter; label: string }[] = [
    { value: "all", label: t("publicTrips:trip_list.filters.all_option") },
    { value: "active", label: t("publicTrips:trip_list.filters.active_option") },
    { value: "past", label: t("publicTrips:trip_list.filters.past_option") },
    { value: "closed", label: t("publicTrips:trip_list.filters.closed_option") },
  ];

  return (
    <PageWrapper>
      <HtmlMeta title={t("publicTrips:my_trips_heading")} />
      <TitleRow>
        <StyledBackButton onClick={() => router.back()} aria-label={t("communities:previous_page")}>
          <BackIcon />
        </StyledBackButton>
        <Typography variant="h1">{t("publicTrips:my_trips_heading")}</Typography>
        <FeatureBadge />
      </TitleRow>
      {error && <Alert severity="error">{error.message}</Alert>}
      {offersError && <Alert severity="error">{offersError.message}</Alert>}
      {isLoading ? (
        <TripsList>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} variant="rounded" height={180} sx={{ borderRadius: 1 }} />
          ))}
        </TripsList>
      ) : (
        <>
          {hasResults && (
            <FilterRow>
              {filters.map((f) => (
                <Chip
                  key={f.value}
                  label={f.label}
                  aria-pressed={filter === f.value}
                  sx={{
                    border: 0,
                    bgcolor: filter === f.value ? "action.selected" : "transparent",
                    color: filter === f.value ? "primary.main" : "text.secondary",
                  }}
                  onClick={() => setFilter(f.value)}
                  color={filter === f.value ? "primary" : "default"}
                  variant={filter === f.value ? "filled" : "outlined"}
                />
              ))}
            </FilterRow>
          )}
          <TripsList>
            {!hasResults ? (
              <EmptyState>
                <Typography variant="body1">{t("publicTrips:trip_list.mine_empty_placeholder")}</Typography>
                <Typography variant="body1">{t("dashboard:public_trips.empty_description")}</Typography>
                <Button component={Link} href={communitiesRoute} sx={{ mt: 2 }}>
                  {t("dashboard:browse_all_communities")}
                </Button>
              </EmptyState>
            ) : filteredTrips.length === 0 ? (
              <EmptyState>
                <Typography variant="body1">{t("publicTrips:trip_list.filters.no_match_placeholder")}</Typography>
              </EmptyState>
            ) : (
              filteredTrips.map((trip) => (
                <PublicTripCard
                  key={trip.tripId}
                  id={publicTripAnchorId(trip.tripId)}
                  trip={trip}
                  ownerView
                  invitations={offersByTrip?.get(trip.tripId)}
                />
              ))
            )}
          </TripsList>
          {hasResults && (
            <PaginationRow>
              <Button onClick={goPrev} disabled={pageIndex === 0} startIcon={<ChevronLeft />}>
                {t("publicTrips:trip_list.pagination.previous_button")}
              </Button>
              <Typography variant="body2">
                {t("publicTrips:trip_list.pagination.page_indicator", {
                  current: pageIndex + 1,
                })}
              </Typography>
              <Button onClick={goNext} disabled={!data?.nextPageToken} endIcon={<ChevronRight />}>
                {t("publicTrips:trip_list.pagination.next_button")}
              </Button>
            </PaginationRow>
          )}
        </>
      )}
    </PageWrapper>
  );
}
