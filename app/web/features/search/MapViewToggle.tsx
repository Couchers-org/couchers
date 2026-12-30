import { FormatListBulleted } from "@mui/icons-material";
import { IconButton, ToggleButton, ToggleButtonGroup } from "@mui/material";
import { MapIcon } from "components/Icons";
import { useTranslation } from "i18n";
import { SEARCH } from "i18n/namespaces";

import { MapViewOptions, MapViews } from "./utils/constants";

interface MapViewToggleProps {
  mapView: MapViewOptions;
  onMapViewChange: (mapView: MapViewOptions) => void;
  // In the desktop toolbar show all three views. In the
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
        {showsMap ? <MapIcon fontSize="small" /> : <FormatListBulleted fontSize="small" />}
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
        gap: 0.5,
        "& .MuiToggleButtonGroup-grouped": { border: "none", borderRadius: "24px", px: 2.25, py: 1, fontWeight: 500 },
      }}
    >
      <ToggleButton value={MapViews.LIST_ONLY}>{t("views.list")}</ToggleButton>
      <ToggleButton value={MapViews.MAP_AND_LIST}>{t("views.split")}</ToggleButton>
      <ToggleButton value={MapViews.MAP_ONLY}>{t("views.map")}</ToggleButton>
    </ToggleButtonGroup>
  );
};

export default MapViewToggle;
