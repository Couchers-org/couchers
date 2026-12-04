import { FormatListBulleted, MapOutlined } from "@mui/icons-material";
import { ToggleButton, ToggleButtonGroup } from "@mui/material";
import { useTranslation } from "i18n";
import { SEARCH } from "i18n/namespaces";
import { theme } from "theme";

import { MapViewOptions, MapViews } from "./utils/constants";

interface MapViewToggleProps {
  mapView: MapViewOptions;
  onMapViewChange: (mapView: MapViewOptions) => void;
  // over the map beside the search bar, so it needs its own background and shadow, and is sized to match the bar
  // (otherwise it sits small in the results line)
  floating?: boolean;
}

const MapViewToggle = ({ mapView, onMapViewChange, floating = false }: MapViewToggleProps) => {
  const { t } = useTranslation([SEARCH]);

  return (
    <ToggleButtonGroup
      exclusive
      size={floating ? "medium" : "small"}
      color="primary"
      value={mapView}
      // ignore a tap on the view that's already selected, which would deselect it
      onChange={(_event, view: MapViewOptions | null) => view && onMapViewChange(view)}
      aria-label={t("search:views.choose_map_view")}
      sx={{
        flexShrink: 0,
        ...(floating && {
          borderRadius: "20px",
          boxShadow: theme.shadows[4],
          backgroundColor: "var(--mui-palette-background-paper)",
        }),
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
