import { FormatListBulleted, MapOutlined } from "@mui/icons-material";
import { IconButton, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useTranslation } from "i18n";
import { SEARCH } from "i18n/namespaces";
import { theme } from "theme";

import { MapViewOptions, MapViews } from "./utils/constants";

interface MapViewToggleProps {
  mapView: MapViewOptions;
  onMapViewChange: (mapView: MapViewOptions) => void;
  // over the map beside the search bar: both views side by side, with a background and shadow. Otherwise, in the
  // results line, one button that switches to the other view, to leave room for the results text
  floating?: boolean;
}

const MapViewToggle = ({ mapView, onMapViewChange, floating = false }: MapViewToggleProps) => {
  const { t } = useTranslation([SEARCH]);

  if (!floating) {
    const showsMap = mapView === MapViews.LIST_ONLY;
    return (
      <IconButton
        color="primary"
        onClick={() => onMapViewChange(showsMap ? MapViews.MAP_AND_LIST : MapViews.LIST_ONLY)}
        aria-label={showsMap ? t("search:views.map_and_list") : t("search:views.list")}
        // outlined like one segment of the two-button toggle, so it still reads as a button
        sx={{ flexShrink: 0, border: "1px solid var(--mui-palette-divider)", borderRadius: "20px", padding: 0.75 }}
      >
        {showsMap ? <MapOutlined fontSize="small" /> : <FormatListBulleted fontSize="small" />}
      </IconButton>
    );
  }

  return (
    <ToggleButtonGroup
      exclusive
      size="medium"
      color="primary"
      value={mapView}
      // ignore a tap on the view that's already selected, which would deselect it
      onChange={(_event, view: MapViewOptions | null) => view && onMapViewChange(view)}
      aria-label={t("search:views.choose_map_view")}
      sx={{
        flexShrink: 0,
        borderRadius: "20px",
        boxShadow: theme.shadows[4],
        backgroundColor: "var(--mui-palette-background-paper)",
      }}
    >
      <ToggleButton
        value={MapViews.MAP_AND_LIST}
        aria-label={t("search:views.map_and_list")}
        sx={{ borderRadius: "20px 0 0 20px" }}
      >
        <MapOutlined fontSize="small" />
      </ToggleButton>
      <ToggleButton
        value={MapViews.LIST_ONLY}
        aria-label={t("search:views.list")}
        sx={{ borderRadius: "0 20px 20px 0" }}
      >
        <FormatListBulleted fontSize="small" />
      </ToggleButton>
    </ToggleButtonGroup>
  );
};

export default MapViewToggle;
