import { styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import { CalendarIcon } from "components/Icons";
import StyledLink from "components/StyledLink";
import EventCard from "features/communities/events/EventCard";
import { Trans, useTranslation } from "i18n";
import { DASHBOARD } from "i18n/namespaces";
import { useState } from "react";

import { routeToNewEvent } from "../../routes";
import DashboardSectionHeader from "./DashboardSectionHeader";
import { EventListContainer, EventListRowSkeleton } from "./EventListRow";
import useGetDashboard, { Dashboard, DASHBOARD_PAGE_SIZE } from "./useGetDashboard";

const EventGrid = styled("div")(({ theme }) => ({
  display: "grid",
  gap: theme.spacing(2),
  gridTemplateColumns: "repeat(3,minmax(0,1fr))",
  [theme.breakpoints.down("sm")]: { gridTemplateColumns: "minmax(0,1fr)" },
}));
const EmptyStateRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(2),
  padding: theme.spacing(2),
  border: "1px solid var(--mui-palette-divider)",
  borderRadius: 18,
  background: "var(--mui-palette-grey-50)",
}));

const selectCommunityEvents = (dashboard: Dashboard) => dashboard.communityEvents?.eventsList ?? [];

export default function CommunityEvents() {
  const { t } = useTranslation([DASHBOARD]);

  const [currentPageIndex, setCurrentPageIndex] = useState(0);

  const { data: items = [], error, isLoading } = useGetDashboard(selectCommunityEvents);

  const currentItems = items.slice(
    currentPageIndex * DASHBOARD_PAGE_SIZE,
    (currentPageIndex + 1) * DASHBOARD_PAGE_SIZE,
  );
  const hasPreviousPage = currentPageIndex > 0;
  const hasNextPage = (currentPageIndex + 1) * DASHBOARD_PAGE_SIZE < items.length;

  return (
    <div>
      <DashboardSectionHeader
        icon={CalendarIcon}
        title={t("dashboard:events.community_header")}
        hasPrevious={hasPreviousPage}
        hasNext={hasNextPage}
        onPrevious={() => setCurrentPageIndex((i) => i - 1)}
        onNext={() => setCurrentPageIndex((i) => i + 1)}
      />
      {error && <Alert severity="error">{error.message}</Alert>}
      {isLoading ? (
        <EventListContainer>
          {[0, 1, 2].map((i) => (
            <EventListRowSkeleton key={i} />
          ))}
        </EventListContainer>
      ) : currentItems?.length ? (
        <EventGrid>
          {currentItems.map((event) => (
            <EventCard compact key={event.eventId} event={event} />
          ))}
        </EventGrid>
      ) : (
        !error && (
          <EmptyStateRow>
            <Typography variant="body2" sx={{ color: "var(--mui-palette-text-secondary)" }}>
              <Trans
                t={t}
                i18nKey="dashboard:events.your_upcoming_empty_message"
                components={{ createEventLink: <StyledLink href={routeToNewEvent()} /> }}
              />
            </Typography>
          </EmptyStateRow>
        )
      )}
    </div>
  );
}
