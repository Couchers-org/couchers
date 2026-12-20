import type { GeocodeBbox } from "utils/hooks";

/** Normalize longitude into (-180, 180]. */
function wrapLongitude(lon: number): number {
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/** Clamp latitude to [-90, 90]. */
function clampLatitude(lat: number): number {
  return Math.min(90, Math.max(-90, lat));
}

/** Wraps longitudes and clamps latitudes into valid ranges. A box crossing the antimeridian has maxLon < minLon. */
export function normalizeGeoBbox({ minLon, minLat, maxLon, maxLat }: GeocodeBbox): GeocodeBbox {
  return {
    minLon: wrapLongitude(minLon),
    minLat: clampLatitude(minLat),
    maxLon: wrapLongitude(maxLon),
    maxLat: clampLatitude(maxLat),
  };
}

/** A box extending `margin` degrees from the point in every direction, normalized. */
export function geoBboxFromPoint({ lon, lat, margin }: { lon: number; lat: number; margin: number }): GeocodeBbox {
  return normalizeGeoBbox({
    minLon: lon - margin,
    minLat: lat - margin,
    maxLon: lon + margin,
    maxLat: lat + margin,
  });
}
