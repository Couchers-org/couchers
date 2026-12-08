import type { Map as MaplibreMap } from "maplibre-gl";

/**
 * Whether the map is in a usable state. MapLibre nulls `style` on WebGL context
 * loss (e.g. after a long idle tab), so we use it as a proxy for that; the Map
 * instance itself stays non-null. Methods that dereference the style
 * (`getSource`, `setFeatureState`, `removeFeatureState`, `hasImage`, `getLayer`,
 * `setLayoutProperty`, ...) throw on a lost map, so check this before calling them.
 */
export function isMapAvailable(map: MaplibreMap | null | undefined): map is MaplibreMap {
  return map != null && map.style != null;
}
