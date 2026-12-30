import { Pagination, styled } from "@mui/material";
import Alert from "components/Alert";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import LocationAutocomplete from "components/LocationAutocomplete";
import StyledLink from "components/StyledLink";
import TextBody from "components/TextBody";
import { Trans, useTranslation } from "i18n";
import { COMMUNITIES, GLOBAL } from "i18n/namespaces";
import { ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import { routeToNewEvent } from "routes";
import { theme } from "theme";
import { GeocodeResult } from "utils/hooks";

import EventFilter from "./EventFilter";
import EventsList from "./EventsList";
import { useEventSearch } from "./hooks";

const StyledLocationSearch = styled(LocationAutocomplete)(({ theme }) => ({
  width: "min(100%,320px)",
  marginInlineStart: "auto",
  "& .MuiOutlinedInput-root": { borderRadius: 24 },
  [theme.breakpoints.down("sm")]: { width: "100%" },
}));
const StyledRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
  flexWrap: "wrap",
  margin: theme.spacing(1, 0, 3),
}));

const StyledLoadingBox = styled("div")(() => ({
  display: "flex",
  justifyContent: "center",
  padding: theme.spacing(2),
  width: "100%",
  minHeight: theme.spacing(20),
}));

const StyledPagination = styled(Pagination)(() => ({
  display: "flex",
  justifyContent: "center",
  marginTop: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const DiscoverEventsList = ({ tabs }: { tabs?: ReactNode }) => {
  // @TODO - Basically just making the form since LocationAutocomplete required the control prop
  // We don't validate or require this field so it's just a dummy form
  // Too much refactoring needed to change existing components to not require the control prop
  // Might be worth making a new uncontrolled omponent that doesn't require the control prop
  const { control } = useForm<{ location: GeocodeResult | undefined }>({
    mode: "onChange",
  });
  const { t } = useTranslation([GLOBAL, COMMUNITIES]);

  const pageSize = 12;

  const [pageNumber, setPageNumber] = useState(1);
  const [isMyCommunities, setIsMyCommunities] = useState<boolean>(false);
  const [locationResult, setLocationResult] = useState<GeocodeResult | "">("");

  const { data, error, isLoading } = useEventSearch({
    pastEvents: false,
    pageSize,
    pageNumber,
    isMyCommunities,
    searchLocation: locationResult,
  });

  const hasEvents = data && data.eventsList && data.eventsList.length > 0;
  const numPages = Math.ceil((data?.totalItems ?? 0) / pageSize) ?? 1;

  const handlePageNumberChange = (event: React.ChangeEvent<unknown>, value: number) => {
    setPageNumber(value);
  };

  const handleFilterIsMyCommunitiesClick = () => {
    setIsMyCommunities(!isMyCommunities);
    setPageNumber(1);
  };

  const handleOnChangeAutocomplete = (newLocationResult: GeocodeResult) => {
    if (typeof newLocationResult === "object") {
      setLocationResult(newLocationResult);
    } else {
      setLocationResult("");
    }
    setPageNumber(1);
  };

  const renderLocationAutoComplete = () => (
    <StyledLocationSearch
      control={control}
      name="location"
      defaultValue={typeof locationResult === "object" ? locationResult : ""}
      variant="outlined"
      label={t("global:location_autocomplete.search_location_button")}
      onChange={handleOnChangeAutocomplete}
      fieldError={undefined}
      fullWidth
      autocompleteContext="discover-events-list"
      sx={{
        "#location-autocomplete": {
          width: "100%",
        },
      }}
    />
  );

  return (
    <section aria-label={t("communities:discover_events_title")}>
      <StyledRow>
        {tabs}
        <EventFilter aria-pressed={isMyCommunities} onClick={handleFilterIsMyCommunitiesClick}>
          {t("communities:my_communities")}
        </EventFilter>
        {renderLocationAutoComplete()}
      </StyledRow>
      {!hasEvents && !isLoading && (
        <TextBody>
          <Trans
            t={t}
            i18nKey="communities:events_empty_state"
            components={{ createEventLink: <StyledLink href={routeToNewEvent()} /> }}
          />
        </TextBody>
      )}
      {error && <Alert severity="error">{error.message}</Alert>}
      {isLoading && (
        <StyledLoadingBox>
          <CenteredSpinner />
        </StyledLoadingBox>
      )}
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
    </section>
  );
};

export default DiscoverEventsList;
