import { styled, useMediaQuery } from "@mui/material";
import { LngLatLike, MapRef } from "react-map-gl/maplibre";
import { theme } from "theme";

import FilterDialog from "./FilterDialog";
import FloatingSearchControls from "./FloatingSearchControls";
import MapViewToggle from "./MapViewToggle";
import { useSearchFilters } from "./state/useSearchFilters";
import { MapViewOptions, MapViews } from "./utils/constants";

interface SearchControlsProps {
  isFiltersOpen: boolean;
  onCloseFilters: () => void;
  onOpenFilters: () => void;
  mapView: MapViewOptions;
  mapRef: React.RefObject<MapRef | null>;
  onSetMapView: (view: MapViewOptions) => void;
  onZoomIn: (newZoom: number, center?: LngLatLike) => void;
}

const MapControlsWrapper = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: theme.spacing(2),
  padding: theme.spacing(2.5, 0),
  position: "relative",
  zIndex: 2,
  [theme.breakpoints.down("md")]: { padding: theme.spacing(1, 0), flexWrap: "wrap", gap: theme.spacing(0.5) },
}));

const SearchControls = ({
  isFiltersOpen,
  mapView,
  mapRef,
  onCloseFilters,
  onOpenFilters,
  onSetMapView,
  onZoomIn,
}: SearchControlsProps) => {
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const { filters, resetFilters, updateFilter } = useSearchFilters();

  return (
    <>
      <MapControlsWrapper>
        <FloatingSearchControls mapRef={mapRef} onOpenFilters={onOpenFilters} onZoomIn={onZoomIn} />
        {(!isMobile || mapView === MapViews.MAP_ONLY) && (
          <MapViewToggle mapView={mapView} onMapViewChange={onSetMapView} floating />
        )}
      </MapControlsWrapper>
      <FilterDialog
        filters={filters}
        isOpen={isFiltersOpen}
        onCloseDialog={onCloseFilters}
        updateFilter={updateFilter}
        resetFilters={resetFilters}
      />
    </>
  );
};

export default SearchControls;
