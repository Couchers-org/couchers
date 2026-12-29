import { styled, Tooltip } from "@mui/material";
import IconButton from "components/IconButton";
import { FilterIcon } from "components/Icons";
import LocationAutocompleteOutlined from "components/LocationAutocomplete/LocationAutocompleteOutlined";
import NotificationBadge from "components/NotificationBadge";
import { useTranslation } from "i18n";
import { SEARCH } from "i18n/namespaces";
import { LngLatLike, MapRef } from "react-map-gl/maplibre";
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

const StyledControlsWrapper = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1.5),
  width: "min(100%, 550px)",
  "& > button": {
    display: "flex",
    gap: theme.spacing(1),
    fontSize: ".9375rem",
    fontWeight: 500,
    border: "1px solid var(--mui-palette-divider)",
    padding: "11px 16px",
    borderRadius: 28,
    color: "var(--mui-palette-text-primary)",
  },
  [theme.breakpoints.down("sm")]: { "& > button": { padding: 12 }, "& .filterLabel": { display: "none" } },
}));

const StyledLocationAutocompleteOutlined = styled(LocationAutocompleteOutlined)({
  minWidth: 0,
  flex: 1,

  "& input": { minWidth: 0 },
  "& .MuiInputAdornment-root": { marginInline: 0 },
  "& .MuiAutocomplete-endAdornment": { position: "static", transform: "none" },
  "&& .MuiOutlinedInput-root": { paddingInlineEnd: 4 },
  "& .MuiInputBase-root": { height: 46, borderRadius: 26, paddingInlineStart: 16, flexWrap: "nowrap" },
});

const FloatingSearchControls = ({ mapRef, onOpenFilters, onZoomIn }: FloatingSearchNavigationProps) => {
  const { t } = useTranslation([SEARCH]);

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
        <StyledLocationAutocompleteOutlined
          defaultValue={query}
          hasSearchValue={!!query || !!bbox}
          fullWidth
          placeholder={t("search:form.location_field_label")}
          name="location"
          onChange={handleLocationChange}
          onClear={handleClearLocation}
          autocompleteContext="floating-search-controls"
        />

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
              <FilterIcon fontSize="small" color={activeFilterCount ? "primary" : "inherit"} />
            </NotificationBadge>
            <span className="filterLabel">{t("search:form.search_filters")}</span>
          </IconButton>
        </Tooltip>
      </StyledControlsWrapper>
    </>
  );
};

export default FloatingSearchControls;
