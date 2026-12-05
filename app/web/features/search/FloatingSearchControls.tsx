import { Tune } from "@mui/icons-material";
import { styled, Tooltip } from "@mui/material";
import IconButton from "components/IconButton";
import LocationAutocompleteOutlined from "components/LocationAutocomplete/LocationAutocompleteOutlined";
import NotificationBadge from "components/NotificationBadge";
import { useTranslation } from "i18n";
import { SEARCH } from "i18n/namespaces";
import { useState } from "react";
import { LngLatLike, MapRef } from "react-map-gl/maplibre";
import { theme } from "theme";
import { GeocodeResult } from "utils/hooks";

import { useMapSearchState } from "./state/mapSearchContext";
import { initialState } from "./state/mapSearchReducers";
import { useMapSearchActions } from "./state/useMapSearchActions";
import { countActiveFilters, getMapBounds } from "./utils/mapUtils";

interface FloatingSearchNavigationProps {
  mapRef: React.RefObject<MapRef | null>;
  onOpenFilters: () => void;
  onZoomIn: (newZoom: number, center?: LngLatLike, isLocationSearch?: boolean) => void;
}

const StyledControlsWrapper = styled("div")({
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
});

const StyledButtonsContainer = styled("div")(({ theme }) => ({
  display: "flex",
  position: "relative",
  fontSize: " 14px",
  alignItems: "center",
  justifyContent: "space-between",
  height: "auto",
  backgroundColor: "var(--mui-palette-background-paper)",
  borderRadius: "50px",
  boxShadow: theme.shadows[4],
  width: "100%",
  padding: theme.spacing(0.5, 1),
}));

const StyledFlexRow = styled("div")({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
});

const StyledLocationAutocompleteOutlined = styled(LocationAutocompleteOutlined)({
  height: "40px",
  minWidth: "250px",
  maxWidth: "250px",
  marginLeft: theme.spacing(1),

  "& .MuiInputBase-root": {
    height: "40px",
    minWidth: "250px",
    maxWidth: "250px",
    padding: 0,
  },

  "& .MuiInputBase-input": {
    height: "40px",
    padding: 0,
  },

  "& .MuiOutlinedInput-notchedOutline": {
    border: "none",
  },
});

const StyledTuneIcon = styled(Tune, {
  shouldForwardProp: (prop) => prop !== "hasActiveFilters",
})<{ hasActiveFilters: boolean }>(({ hasActiveFilters }) => ({
  color: hasActiveFilters ? "var(--mui-palette-primary-main)" : "var(--mui-palette-grey-500)",
  fontSize: "38px",
  cursor: "pointer",
  height: "20px",
  width: "20px",
  padding: 0,
}));

const FloatingSearchControls = ({ mapRef, onOpenFilters, onZoomIn }: FloatingSearchNavigationProps) => {
  const { t } = useTranslation([SEARCH]);
  // Hints/errors from the location field render here, below the pill.
  const [helperTextContainer, setHelperTextContainer] = useState<HTMLDivElement | null>(null);

  const {
    search: { bbox, query },
    filters,
  } = useMapSearchState();
  const activeFilterCount = countActiveFilters(filters, initialState.filters);

  const { clearSearchInputValue, setLocationInputValue } = useMapSearchActions();

  const handleLocationChange = (value: GeocodeResult | undefined) => {
    if (value) {
      setLocationInputValue({
        center: [value.location.lng, value.location.lat],
        location: value,
        zoom: 10,
      });

      onZoomIn(10, [value.location.lng, value.location.lat], true);
    }
  };

  const handleClearLocation = () => {
    const bbox = getMapBounds(mapRef);

    clearSearchInputValue(bbox);
  };

  return (
    <>
      <StyledControlsWrapper>
        <StyledButtonsContainer>
          <StyledFlexRow>
            <StyledLocationAutocompleteOutlined
              defaultValue={query}
              hasSearchValue={!!query || !!bbox}
              fullWidth={false}
              placeholder={t("search:form.location_field_label")}
              name="location"
              onChange={handleLocationChange}
              onClear={handleClearLocation}
              preferCity
              requirePeliasGid={false}
              autocompleteContext="floating-search-controls"
              helperTextContainer={helperTextContainer}
            />
          </StyledFlexRow>

          <Tooltip title={t("search:form.search_filters")}>
            <IconButton
              aria-label={
                activeFilterCount > 0
                  ? t("search:form.search_filters_with_count_a11y", { count: activeFilterCount })
                  : t("search:form.search_filters")
              }
              onClick={onOpenFilters}
              size="small"
              // room for the badge, which sticks out past the icon's top right
              sx={{ marginRight: activeFilterCount > 0 ? 0.75 : 0 }}
            >
              <NotificationBadge count={activeFilterCount}>
                <StyledTuneIcon hasActiveFilters={activeFilterCount > 0} />
              </NotificationBadge>
            </IconButton>
          </Tooltip>
        </StyledButtonsContainer>
        <div ref={setHelperTextContainer} />
      </StyledControlsWrapper>
    </>
  );
};

export default FloatingSearchControls;
