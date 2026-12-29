import { Pagination, styled } from "@mui/material";
import Alert from "components/Alert";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import StyledLink from "components/StyledLink";
import TextBody from "components/TextBody";
import { EventsType } from "features/queryKeys";
import { Trans, useTranslation } from "i18n";
import { COMMUNITIES } from "i18n/namespaces";
import { ReactNode, useState } from "react";
import { routeToNewEvent } from "routes";
import { theme } from "theme";

import EventFilter from "./EventFilter";
import EventsList from "./EventsList";
import { useListMyEvents } from "./hooks";

const StyledFilterTagContainer = styled("div")(() => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
  flexWrap: "wrap",
  marginTop: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const StyledEmptyBody = styled(TextBody)(() => ({
  marginBottom: theme.spacing(2),
}));

const StyledPagination = styled(Pagination)(() => ({
  display: "flex",
  justifyContent: "center",
  marginTop: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const MyEventsList = ({ tabs }: { tabs?: ReactNode }) => {
  const { t } = useTranslation([COMMUNITIES]);
  const pageSize = 5;

  const [pageNumber, setPageNumber] = useState(1);
  const [eventType, setEventType] = useState<EventsType>("upcoming");
  const [showCancelled, setShowCancelled] = useState<boolean>(false);

  const { data, error, isLoading } = useListMyEvents({
    pastEvents: eventType === "past",
    pageSize,
    pageNumber,
    showCancelled,
  });

  const hasEvents = data && data.eventsList && data.eventsList.length > 0;
  const numPages = Math.ceil((data?.totalItems ?? 0) / pageSize) ?? 1;

  const handlePageNumberChange = (event: React.ChangeEvent<unknown>, value: number) => {
    setPageNumber(value);
  };

  const handleFilterPastClick = () => {
    if (eventType === "upcoming") {
      setEventType("past");
    } else {
      setEventType("upcoming");
    }
    setPageNumber(1);
  };

  const handleFilterShowCancelledClick = () => {
    setShowCancelled(!showCancelled);
    setPageNumber(1);
  };

  return (
    <>
      <StyledFilterTagContainer>
        {tabs}
        <EventFilter aria-pressed={eventType === "past"} onClick={handleFilterPastClick}>
          {t("communities:past")}
        </EventFilter>
        <EventFilter aria-pressed={showCancelled} onClick={handleFilterShowCancelledClick}>
          {t("communities:show_cancelled_events")}
        </EventFilter>
      </StyledFilterTagContainer>
      {!hasEvents && !isLoading && (
        <StyledEmptyBody>
          <Trans
            t={t}
            i18nKey="communities:events_empty_state"
            components={{ createEventLink: <StyledLink href={routeToNewEvent()} /> }}
          />
        </StyledEmptyBody>
      )}
      {error && <Alert severity="error">{error.message}</Alert>}
      {isLoading && <CenteredSpinner minHeight="theme.spacing(20)" />}
      {hasEvents && !isLoading && (
        <>
          <EventsList events={data.eventsList} isVerticalStyle />
          <StyledPagination
            count={numPages}
            page={pageNumber}
            color="primary"
            onChange={handlePageNumberChange}
            size="large"
          />
        </>
      )}
    </>
  );
};

export default MyEventsList;
