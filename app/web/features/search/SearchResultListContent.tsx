import { Tune } from "@mui/icons-material";
import { Alert, Box, Link, styled, Typography, useMediaQuery } from "@mui/material";
import { DEFAULT_DRAWER_WIDTH } from "components/ResizeableDrawer";
import { RpcError } from "grpc-web";
import { useTranslation } from "i18n";
import { SEARCH } from "i18n/namespaces";
import { TFunction } from "i18next";
import { HostingStatus } from "proto/api_pb";
import { SearchUser } from "proto/search_pb";
import { ReactNode } from "react";
import { theme } from "theme";

import { ResultsRange } from "./hooks/useUserSearch";
import MapViewToggle from "./MapViewToggle";
import SearchResultUserCard from "./SeachResultUserCard";
import { useMapSearchState } from "./state/mapSearchContext";
import { initialState } from "./state/mapSearchReducers";
import { MapViews } from "./utils/constants";
import { countActiveFilters } from "./utils/mapUtils";

interface SearchResultListContentProps {
  error: RpcError | null;
  // shown after the cards, e.g. paging
  footer?: ReactNode;
  mapView: MapViews;
  currentRange: ResultsRange;
  onOpenFilters: () => void;
  onSetMapView: (view: MapViews) => void;
  onUserCardClick: (userId: number) => void;
  showAlert: boolean;
  showTopSpace?: boolean;
  totalFilteredItems: number | undefined;
  totalUnfilteredItems: number | undefined;
  users: SearchUser.AsObject[] | undefined;
}

const ListContentWrapper = styled(Box, {
  shouldForwardProp: (prop) => prop !== "showTopSpace",
})<{ showTopSpace: boolean }>(({ showTopSpace }) => ({
  width: "100%",
  padding: theme.spacing(0.5, 2),
  // grows with the cards, so the pinned results line stays pinned all the way down
  minHeight: "100%",
  ...(showTopSpace && { paddingTop: theme.spacing(10) }),
}));

const UserCardsWrapper = styled("div")(({ theme }) => ({
  display: "grid",
  gridTemplateColumns: `repeat(auto-fill, minmax(${DEFAULT_DRAWER_WIDTH - 50}px, 1fr))`, // Responsive columns
  gap: theme.spacing(2),
  justifyContent: "start",
  width: "100%",
  paddingBottom: theme.spacing(2),

  [theme.breakpoints.down("md")]: {
    display: "flex",
    flexDirection: "column",
    gap: theme.spacing(1),
  },
}));

const StyledCardWrapper = styled("div")(({ theme }) => ({
  display: "flex",
  // space around the highlighted card when it's scrolled into view
  scrollMarginBlock: theme.spacing(2),

  [theme.breakpoints.up("md")]: {
    // fits a full 5-line about, so every desktop card is the same height
    minHeight: "14.5rem",
  },
}));

const SummaryRow = styled("div", {
  shouldForwardProp: (prop) => prop !== "isPinned",
})<{ isPinned: boolean }>(({ theme, isPinned }) => ({
  display: "flex",
  // the toggle lines up with the top line of text
  alignItems: "flex-start",
  gap: theme.spacing(1),
  width: "100%",
  padding: theme.spacing(1, 0),
  // stays under the search bar while the list scrolls
  ...(isPinned && {
    position: "sticky",
    top: 0,
    zIndex: 1,
    backgroundColor: "var(--mui-palette-background-paper)",
  }),
}));

interface ResultsSummary {
  // how many members match, e.g. "1,240 members in Berlin"
  matching: string;
  // everyone in the area, when filters hide some, e.g. "of 5,090 members in this area"
  areaTotal: string | null;
}

/** The results line: how many members match, and how many are in the area when filters hide some. */
function getResultsSummary({
  t,
  numResults,
  totalFilteredItems,
  totalUnfilteredItems,
  searchKeyword,
  placeName,
  onlyHosts,
}: {
  t: TFunction;
  numResults: number | undefined;
  totalFilteredItems: number;
  totalUnfilteredItems: number;
  searchKeyword: string | undefined;
  placeName: string | undefined;
  // true when the hosting filter only lets through people who can or may host
  onlyHosts: boolean;
}): ResultsSummary | null {
  if (numResults === undefined) return null;
  const where = placeName ? "in_place" : "in_area";
  const who = onlyHosts ? "hosts" : "members";

  if (numResults === 0) {
    // a keyword is a filter too, though keyword searches don't get an area total
    if (totalUnfilteredItems === 0 && !searchKeyword) {
      return { matching: t("search:search_result.no_user_result_message"), areaTotal: null };
    }
    return {
      matching: t(`search:search_result.results_summary.no_matching_${who}_message`),
      areaTotal:
        totalUnfilteredItems > 0
          ? t(`search:search_result.results_summary.area_total_${where}_message`, {
              count: totalUnfilteredItems,
              place_name: placeName,
            })
          : null,
    };
  }
  return {
    matching: t(`search:search_result.results_summary.matching_${who}_${where}_message`, {
      count: totalFilteredItems,
      place_name: placeName,
    }),
    areaTotal:
      totalUnfilteredItems > totalFilteredItems
        ? t("search:search_result.results_summary.out_of_area_total_message", { count: totalUnfilteredItems })
        : null,
  };
}

const SearchResultListContent = ({
  error,
  footer,
  mapView,
  currentRange,
  onOpenFilters,
  onSetMapView,
  onUserCardClick,
  showAlert,
  showTopSpace = false,
  totalFilteredItems,
  totalUnfilteredItems,
  users,
}: SearchResultListContentProps) => {
  const { t } = useTranslation([SEARCH]);
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const { filters, selectedUserId, uiOnly } = useMapSearchState();

  const isOnlyHostsFilter =
    !!filters.hostingStatus?.length &&
    filters.hostingStatus.every(
      (status) => status === HostingStatus.HOSTING_STATUS_CAN_HOST || status === HostingStatus.HOSTING_STATUS_MAYBE,
    );
  const activeFilterCount = countActiveFilters(filters, initialState.filters);

  const summary = getResultsSummary({
    t,
    numResults: users?.length,
    totalFilteredItems: totalFilteredItems ?? 0,
    totalUnfilteredItems: totalUnfilteredItems ?? 0,
    searchKeyword: filters.query,
    placeName: uiOnly.placeName,
    onlyHosts: isOnlyHostsFilter,
  });

  // fills the grey line only when nothing else would be on it, so it's never empty
  const showPageRange = (users ?? []).length > 0 && !summary?.areaTotal && !filters.query && activeFilterCount === 0;

  return (
    <ListContentWrapper showTopSpace={showTopSpace}>
      {error && (
        <Alert
          severity="error"
          sx={{
            height: "fit-content",
            width: "100%",
            marginBottom: theme.spacing(2),
          }}
        >
          {t("search:error_loading_users")}
        </Alert>
      )}
      {showAlert && (
        <Alert
          severity="info"
          sx={{
            height: "fit-content",
            width: "100%",
            marginTop: theme.spacing(1),
          }}
        >
          {t("search:choose_search_criteria")}
        </Alert>
      )}
      <SummaryRow isPinned={isMobile && mapView === MapViews.LIST_ONLY}>
        {summary && (
          <Box sx={{ flex: 1, minWidth: 0 }}>
            {/* two lines at most in any language: each line is cut short with "…" rather than wrapping */}
            <Typography component="h2" noWrap title={summary.matching} sx={{ fontSize: "0.9375rem", fontWeight: 700 }}>
              {summary.matching}
            </Typography>
            {/* the grey line: area total, page position and active filters (opens them), whichever apply */}
            {(summary.areaTotal || activeFilterCount > 0 || showPageRange || filters.query) && (
              <Typography
                variant="body2"
                color="textSecondary"
                sx={{
                  display: "flex",
                  alignItems: "center",
                  columnGap: 0.5,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  // text shortens with "…", the keyword first; separators and the filters link never do
                  "& > span:not([aria-hidden])": { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
                  "& > *": { flexShrink: 0 },
                  "& > span[data-shrink]": { flexShrink: 1 },
                  "& > span[data-shrink='first']": { flexShrink: 100 },
                }}
              >
                {[
                  summary.areaTotal && (
                    <span key="area-total" data-shrink>
                      {summary.areaTotal}
                    </span>
                  ),
                  showPageRange && (
                    <span key="page-range">
                      {t("search:search_result.results_summary.page_range_message", {
                        first_result_number: currentRange.startIndex + 1,
                        last_result_number: currentRange.endIndex,
                      })}
                    </span>
                  ),
                  // shown so a typo is easy to spot
                  filters.query && (
                    <span key="keyword" data-shrink="first" title={filters.query}>
                      {t("search:search_result.results_summary.matching_keyword_message", {
                        search_keyword: filters.query,
                      })}
                    </span>
                  ),
                  activeFilterCount > 0 && (
                    <Link
                      key="filters"
                      component="button"
                      variant="body2"
                      underline="hover"
                      onClick={onOpenFilters}
                      sx={{
                        fontWeight: 500,
                        lineHeight: "inherit",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 0.25,
                      }}
                    >
                      <Tune sx={{ fontSize: 16 }} aria-hidden />
                      {t("search:search_result.results_summary.active_filters_link", { count: activeFilterCount })}
                    </Link>
                  ),
                ]
                  .filter(Boolean)
                  .flatMap((part, index) =>
                    index === 0
                      ? [part]
                      : [
                          <span key={`separator-${index}`} aria-hidden>
                            ·
                          </span>,
                          part,
                        ],
                  )}
              </Typography>
            )}
          </Box>
        )}

        {isMobile && (
          <Box sx={{ marginLeft: "auto" }}>
            <MapViewToggle mapView={mapView} onMapViewChange={onSetMapView} />
          </Box>
        )}
      </SummaryRow>
      <UserCardsWrapper>
        {users?.map((user, index) => (
          <StyledCardWrapper key={user?.userId} id={`search-result-${user?.userId}`}>
            <SearchResultUserCard
              isHighlighted={selectedUserId === user.userId}
              onUserCardClick={onUserCardClick}
              position={index}
              user={user}
            />
          </StyledCardWrapper>
        ))}
      </UserCardsWrapper>
      {footer}
    </ListContentWrapper>
  );
};

export default SearchResultListContent;
