import { styled, useMediaQuery } from "@mui/material";
import { LngLatLike, MapRef } from "react-map-gl/maplibre";
import { theme } from "theme";

import FilterDialog from "./FilterDialog";
import FloatingSearchControls from "./FloatingSearchControls";
import MapViewToggle from "./MapViewToggle";
import { useSearchFilters } from "./state/useSearchFilters";
import { MapViewOptions, MapViews } from "./utils/constants";

interface SearchControlsProps {
  drawerWidth: number;
  isFiltersOpen: boolean;
  onCloseFilters: () => void;
  onOpenFilters: () => void;
  mapView: MapViewOptions;
  mapRef: React.RefObject<MapRef | null>;
  onSetMapView: (view: MapViewOptions) => void;
  onZoomIn: (newZoom: number, center?: LngLatLike) => void;
}

const MapControlsWrapper = styled("div", {
  shouldForwardProp: (prop) => prop !== "isDualView" && prop !== "drawerWidth" && prop !== "isMobile",
})<{ drawerWidth: number; isDualView: boolean; isMobile: boolean }>(({ theme, drawerWidth, isDualView, isMobile }) => ({
  display: "flex",
  alignItems: "center",
  width: "100%",
  marginTop: theme.spacing(2),
  flexDirection: "column",
  gap: theme.spacing(2),

  [theme.breakpoints.down("md")]: {
    marginTop: theme.spacing(1),
  },

  ...(!isMobile && {
    position: "absolute",
    top: theme.spacing(1),
    zIndex: 2,
    right: 0,
  }),

  ...(!isMobile &&
    isDualView && {
      ...(drawerWidth > window.innerWidth / 2
        ? { left: 0, width: `${drawerWidth}px` }
        : { right: 0, width: `calc(100% - ${drawerWidth}px)` }),
    }),
}));

const CenterAligner = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  width: "100%",
  gap: theme.spacing(1),
  justifyContent: "center",
}));

const SearchControls = ({
  drawerWidth,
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

  const handleMapViewChange = (view: MapViewOptions) => {
    onSetMapView(view);
  };

  return (
    <>
      {!isMobile && (
        <MapControlsWrapper
          drawerWidth={drawerWidth}
          isDualView={mapView === MapViews.MAP_AND_LIST}
          isMobile={isMobile}
          onClick={(e) => e.stopPropagation()}
        >
          <CenterAligner>
            <MapViewToggle mapView={mapView} onMapViewChange={handleMapViewChange} floating size="medium" />
            <FloatingSearchControls mapRef={mapRef} onOpenFilters={onOpenFilters} onZoomIn={onZoomIn} />
          </CenterAligner>
        </MapControlsWrapper>
      )}
      {isMobile && (
        <MapControlsWrapper
          drawerWidth={drawerWidth}
          isDualView={mapView === MapViews.MAP_AND_LIST}
          isMobile={isMobile}
          onClick={(e) => e.stopPropagation()}
        >
          <CenterAligner>
            <FloatingSearchControls mapRef={mapRef} onOpenFilters={onOpenFilters} onZoomIn={onZoomIn} />
          </CenterAligner>
        </MapControlsWrapper>
      )}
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
