import { styled } from "@mui/material";
import { RpcError } from "grpc-web";
import { SearchUser } from "proto/search_pb";
import { LngLatLike, MapRef } from "react-map-gl/maplibre";

import { ResultsRange } from "./hooks/useUserSearch";
import MapSearchResultsList from "./MapSearchResultsList";
import MapView from "./MapView";
import { useMapSearchState } from "./state/mapSearchContext";
import { useMapSearchActions } from "./state/useMapSearchActions";
import { MapViewOptions, MapViews, MAX_ZOOM_LEVEL } from "./utils/constants";
import { clearMapFeatureState, setMapFeatureState } from "./utils/mapUtils";

interface MapSearchContentProps {
  error: RpcError | null;
  drawerWidth: number;
  hasPreviousPage: boolean | undefined;
  hasNextPage: boolean | undefined;
  isLoading: boolean;
  mapRef: React.RefObject<MapRef | null>;
  mapView: MapViewOptions;
  currentRange: ResultsRange;
  onDrawerWidthChange: (width: number) => void;
  onLoadPreviousPage: () => void;
  onLoadNextPage: () => void;
  onOpenFilters: () => void;
  onSetMapView: (view: MapViewOptions) => void;
  onZoomIn: (newZoom: number, center?: LngLatLike) => void;
  onZoomOut: (newZoom: number) => void;
  totalFilteredItems: number;
  totalUnfilteredItems: number;
  users: SearchUser.AsObject[] | undefined;
}

const Wrapper = styled("div")(({ theme }) => ({
  display: "flex",
  height: "100%",
  width: "100%",
  overflow: "hidden",

  [theme.breakpoints.down("md")]: {
    flexDirection: "column",
  },
}));

const SearchResultsContainer = styled("div", {
  shouldForwardProp: (prop) => prop !== "drawerWidth" && prop !== "isListOnlyView",
})<{ drawerWidth: number; isListOnlyView: boolean }>(({ theme, drawerWidth, isListOnlyView }) => ({
  display: "flex",
  height: "100%",
  width: isListOnlyView ? "100%" : `${drawerWidth}px`,

  ...(!isListOnlyView && {
    [theme.breakpoints.down("md")]: {
      width: "100%",
      height: "45%",
      minHeight: 0,
      order: 2,
      boxShadow: "0px -2px 4px rgba(0,0,0,0.1)",
      overflow: "hidden",
    },
  }),
}));

const MapContainer = styled("div", {
  shouldForwardProp: (prop) => prop !== "drawerWidth" && prop !== "isListOnlyView",
})<{ drawerWidth: number; isListOnlyView: boolean }>(({ theme, drawerWidth, isListOnlyView }) => ({
  width: `calc(100% - ${drawerWidth}px)`,
  height: "100%",
  position: "relative",
  borderRadius: 22,
  overflow: "hidden",
  display: "flex",
  alignItems: "center",
  ...(isListOnlyView && {
    width: 0,
    height: 0,
    overflow: "hidden",
    position: "absolute",
    pointerEvents: "none",
  }),

  [theme.breakpoints.down("md")]: {
    width: "100%",
    height: "55%",
    order: 1,
    ...(isListOnlyView && {
      width: 0,
      height: 0,
    }),
  },
}));

const MapSearchContent = ({
  error,
  drawerWidth,
  hasPreviousPage,
  hasNextPage,
  isLoading,
  mapRef,
  mapView,
  currentRange,
  onDrawerWidthChange,
  onLoadPreviousPage,
  onLoadNextPage,
  onOpenFilters,
  onSetMapView,
  onZoomIn,
  onZoomOut,
  totalFilteredItems,
  totalUnfilteredItems,
  users,
}: MapSearchContentProps) => {
  const { setSelectedUserId } = useMapSearchActions();
  const { selectedUserId } = useMapSearchState();

  const handleUserCardClick = (userId: number) => {
    if (mapView === MapViews.LIST_ONLY) {
      return;
    }

    if (userId === selectedUserId) {
      clearMapFeatureState(mapRef);
      setSelectedUserId(undefined);
      return;
    }

    clearMapFeatureState(mapRef);
    setSelectedUserId(userId);

    if (mapRef.current) {
      const user = users?.find((user) => user.userId === userId);
      setMapFeatureState(mapRef, userId.toString(), true);
      onZoomIn(MAX_ZOOM_LEVEL, [user?.lng || 0, user?.lat || 0]);
    }
  };

  return (
    <Wrapper>
      {mapView !== MapViews.MAP_ONLY && (
        <SearchResultsContainer drawerWidth={drawerWidth} isListOnlyView={mapView === MapViews.LIST_ONLY}>
          <MapSearchResultsList
            error={error}
            hasPreviousPage={hasPreviousPage}
            hasNextPage={hasNextPage}
            isLoading={isLoading}
            mapView={mapView}
            currentRange={currentRange}
            onDrawerWidthChange={onDrawerWidthChange}
            onLoadPreviousPage={onLoadPreviousPage}
            onLoadNextPage={onLoadNextPage}
            onOpenFilters={onOpenFilters}
            onSetMapView={onSetMapView}
            onUserCardClick={handleUserCardClick}
            totalFilteredItems={totalFilteredItems}
            totalUnfilteredItems={totalUnfilteredItems}
            users={users}
          />
        </SearchResultsContainer>
      )}
      <MapContainer
        sx={mapView === MapViews.MAP_ONLY ? { "&&": { width: "100%", height: "100%" } } : undefined}
        drawerWidth={drawerWidth}
        isListOnlyView={mapView === MapViews.LIST_ONLY}
      >
        <MapView isLoading={isLoading} mapRef={mapRef} onZoomIn={onZoomIn} onZoomOut={onZoomOut} users={users} />
      </MapContainer>
    </Wrapper>
  );
};

export default MapSearchContent;
