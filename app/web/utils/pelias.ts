import { LngLat } from "maplibre-gl";
import { toAcceptLanguage } from "utils/acceptLanguage";
import type { GeocodeBbox, GeocodeResult } from "utils/hooks";

/**
 * Client for Geocode.earth (Pelias): autocomplete and reverse geocoding, called
 * straight from the browser with a public, referrer-restricted API key.
 */

/** The properties of a Pelias GeoJSON feature, as returned by GET /v1/autocomplete. */
export interface PeliasFeatureProperties {
  /** Global id in the form "{source}:{layer}:{id}", e.g. "whosonfirst:locality:101751119". */
  gid: string;
  /** Place type, e.g. "locality", "region", "country", "venue". */
  layer: string;
  /** Formatted display name, e.g. "Paris, Île-de-France, France". */
  label: string;
  /** The matched name, e.g. "Paris". */
  name: string;
  country?: string;
  /** ISO 3166-1 alpha-3 country code, e.g. "FRA". */
  country_a?: string;
  macroregion?: string;
  region?: string;
  region_a?: string;
  macrocounty?: string;
  county?: string;
  localadmin?: string;
  localadmin_gid?: string;
  locality?: string;
  locality_gid?: string;
  borough?: string;
  neighbourhood?: string;
  continent?: string;
  /** Street-level components, present on addresses and on many venues. */
  housenumber?: string;
  street?: string;
}

export interface PeliasFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    /** [longitude, latitude] */
    coordinates: [number, number];
  };
  properties: PeliasFeatureProperties;
  /** [minLon, minLat, maxLon, maxLat]. Absent for point results such as an address or venue. */
  bbox?: [number, number, number, number];
}

export interface PeliasResponse {
  type: "FeatureCollection";
  features: PeliasFeature[];
}

export interface FocusPoint {
  lat: number;
  lon: number;
}

/** How a Pelias request failed. `status` alone can't tell a timeout from a missing key or a garbage 200 body. */
export type PeliasErrorKind = "http" | "network" | "timeout" | "aborted" | "config" | "invalid_response";

/** Every Pelias request failure, so callers (see `utils/geocode.ts`) handle a single error type. */
export class PeliasError extends Error {
  /** HTTP status of the failed response. Undefined for network failures, timeouts and misconfiguration. */
  readonly status?: number;
  readonly kind: PeliasErrorKind;

  constructor(message: string, status?: number, kind: PeliasErrorKind = status === undefined ? "network" : "http") {
    super(message);
    this.name = "PeliasError";
    this.status = status;
    this.kind = kind;
  }
}

/** Layers that are administrative areas rather than specific places. */
const REGION_LAYERS = new Set(["continent", "country", "dependency", "macroregion", "region", "macrocounty", "county"]);

/**
 * Layers whose `name` is always the label, and which are not inside a city.
 * Their hierarchy locality can be a centroid artifact (e.g. the macrocounty
 * "Arrondissement de Lorient" carrying localadmin "Brandérion").
 */
const MATCHED_NAME_PRIMARY_LAYERS = new Set([
  "continent",
  "country",
  "dependency",
  "macroregion",
  "region",
  "macrocounty",
  "county",
]);

/** `preferCity` promotes the first of the preferred layers over a leading one of the deprioritized layers. */
const PREFER_CITY_LAYERS = new Set(["locality", "localadmin", "venue"]);
const DEPRIORITIZE_WHEN_PREFER_CITY = new Set(["neighbourhood", "microhood", "macrocounty"]);

/** Layers that name a point rather than an area, so a destination search keeps only a few of them. */
const PRECISE_LAYERS = new Set(["venue", "address", "street", "intersection"]);

/** How many precise hits a `preferCity` search keeps. */
const MAX_PRECISE_RESULTS = 2;

/** Half-width in degrees (~11km) of the bbox synthesised for point results. */
const POINT_BBOX_MARGIN = 0.1;

const REQUEST_TIMEOUT_MS = 10_000;

const BASE_URL = process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL;
const API_KEY = process.env.NEXT_PUBLIC_GEOCODE_EARTH_KEY;

/**
 * Whether Pelias's own `label` includes the region abbreviation, e.g. "New York,
 * NY, USA" but not "Paris, France". Pelias omits it for a city coextensive with
 * its region, which saves us keeping a per-country rule.
 */
export function labelHasRegionAbbrev(properties: PeliasFeatureProperties): boolean {
  const { label, region_a } = properties;
  if (!label || !region_a) {
    return false;
  }
  // TODO(#10374): Make resilient to localized separators
  return label.split(",").some((part) => part.trim() === region_a);
}

/**
 * The short display label: the matched name, plus the containing city for
 * precise hits and the region abbreviation where Pelias's own label has one.
 * It depends only on the feature, so the same place is always labelled the same.
 *
 * With `collapseToCity` the primary becomes the containing locality instead, so
 * an approximate location (a user's home) never shows the street or venue.
 */
export function simplifyPeliasDisplayName(properties: PeliasFeatureProperties, collapseToCity = false): string {
  const isCoarseAdmin = MATCHED_NAME_PRIMARY_LAYERS.has(properties.layer);
  const primary =
    !isCoarseAdmin && collapseToCity
      ? properties.locality || properties.localadmin || properties.name
      : properties.name;

  // Precise hits need their containing city, or the label says little about where
  // they are (Pelias maps the French département onto `region`: "Rue X, Hérault").
  const containingCity = isCoarseAdmin || collapseToCity ? undefined : properties.locality || properties.localadmin;
  const city = containingCity && containingCity !== primary ? containingCity : undefined;
  const region = properties.region || properties.macroregion;

  // Never abbreviate a region hit itself, or "New York" the city and the state would collide.
  const regionAbbrev =
    !isCoarseAdmin && properties.region_a && properties.region_a !== primary && labelHasRegionAbbrev(properties)
      ? properties.region_a
      : undefined;

  const parts = [
    primary,
    city,
    // The full region name is only a fallback when there's no city or abbreviation.
    regionAbbrev ?? (city ? undefined : region),
    properties.country,
  ].filter((part): part is string => Boolean(part));

  // Drop consecutive duplicates, e.g. a region whose name equals its region field.
  // TODO(#10374): Make resilient to localized separators
  return parts.filter((part, index) => part !== parts[index - 1]).join(", ");
}

/** Moves the first locality/localadmin/venue to the front if a neighbourhood or macrocounty ranks above it. */
export function reorderPreferCity(features: PeliasFeature[]): PeliasFeature[] {
  const preferredIdx = features.findIndex((feature) => PREFER_CITY_LAYERS.has(feature.properties.layer));
  if (preferredIdx <= 0) {
    return features;
  }

  const hasDeprioritizedBefore = features
    .slice(0, preferredIdx)
    .some((feature) => DEPRIORITIZE_WHEN_PREFER_CITY.has(feature.properties.layer));
  if (!hasDeprioritizedBefore) {
    return features;
  }

  const reordered = [...features];
  const [preferred] = reordered.splice(preferredIdx, 1);
  reordered.unshift(preferred);
  return reordered;
}

/** Keeps the highest-ranked `MAX_PRECISE_RESULTS` precise hits, and every coarser one. */
export function capPreciseLayers(features: PeliasFeature[]): PeliasFeature[] {
  let preciseSeen = 0;
  return features.filter((feature) => {
    if (!PRECISE_LAYERS.has(feature.properties.layer)) {
      return true;
    }
    preciseSeen += 1;
    return preciseSeen <= MAX_PRECISE_RESULTS;
  });
}

/** Pelias's `label` omits a venue's street address even when the feature has one, so add it back. */
function withVenueStreetAddress(properties: PeliasFeatureProperties): string {
  if (properties.layer !== "venue" || !properties.street) {
    return properties.label;
  }

  // TODO(#10374): Make resilient to localized separators
  const streetAddress = [properties.housenumber, properties.street].filter(Boolean).join(" ");
  const cityOrRegion = properties.locality || properties.localadmin || properties.region;
  const parts = [properties.name, streetAddress, cityOrRegion, properties.country].filter((part): part is string =>
    Boolean(part),
  );
  // TODO(#10374): Make resilient to localized separators
  return parts.filter((part, index) => part !== parts[index - 1]).join(", ");
}

/** Normalize longitude into (-180, 180]. */
function wrapLongitude(lon: number): number {
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/** Clamp latitude to [-90, 90]. */
function clampLatitude(lat: number): number {
  return Math.min(90, Math.max(-90, lat));
}

/**
 * The feature's bbox, or a small box around its point. Near the antimeridian the
 * synthetic box has maxLon < minLon, the wrapping rectangle the backend expects.
 */
function toGeocodeBbox(feature: PeliasFeature): GeocodeBbox {
  if (feature.bbox) {
    const [minLon, minLat, maxLon, maxLat] = feature.bbox;
    return { minLon, minLat, maxLon, maxLat };
  }

  const [lon, lat] = feature.geometry.coordinates;
  return {
    minLon: wrapLongitude(lon - POINT_BBOX_MARGIN),
    minLat: clampLatitude(lat - POINT_BBOX_MARGIN),
    maxLon: wrapLongitude(lon + POINT_BBOX_MARGIN),
    maxLat: clampLatitude(lat + POINT_BBOX_MARGIN),
  };
}

/** Maps a Pelias feature to a `GeocodeResult`. `displayArea`, if given, supplies the location and bbox. */
export function geocodeResultFromPelias(
  feature: PeliasFeature,
  displayArea?: PeliasFeature,
  collapseToCity = false,
): GeocodeResult {
  const { properties } = feature;
  const geometrySource = displayArea ?? feature;
  const [lon, lat] = geometrySource.geometry.coordinates;

  return {
    peliasGid: properties.gid,
    name: withVenueStreetAddress(properties),
    simplifiedName: simplifyPeliasDisplayName(properties, collapseToCity),
    location: new LngLat(lon, lat),
    bbox: toGeocodeBbox(geometrySource),
    isRegion: REGION_LAYERS.has(properties.layer),
  };
}

/** Drops later results with the same `simplifiedName` as an earlier one, keeping the order. */
export function dedupeBySimplifiedName(results: GeocodeResult[]): GeocodeResult[] {
  const seen = new Set<string>();
  return results.filter((result) => {
    if (seen.has(result.simplifiedName)) {
      return false;
    }
    seen.add(result.simplifiedName);
    return true;
  });
}

/** Fetches and parses a Geocode.earth response, applying our timeout and turning every failure into a `PeliasError`. */
async function fetchPelias(url: URL, signal?: AbortSignal): Promise<PeliasResponse> {
  const controller = new AbortController();
  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const abortFromExternal = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", abortFromExternal);
    }
  }

  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new PeliasError(await response.text(), response.status);
    }

    return (await response.json()) as PeliasResponse;
  } catch (error) {
    if (error instanceof PeliasError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new PeliasError(
        "The location search was cancelled or timed out.",
        undefined,
        timedOut ? "timeout" : "aborted",
      );
    }
    // `response.json()` on a body that is not JSON (e.g. a proxy error page).
    if (error instanceof SyntaxError) {
      throw new PeliasError(error.message, undefined, "invalid_response");
    }
    throw new PeliasError(error instanceof Error ? error.message : "Geocoding request failed.");
  } finally {
    clearTimeout(timeout);
    if (signal) {
      signal.removeEventListener("abort", abortFromExternal);
    }
  }
}

function geocodeResultsFromPelias(features: PeliasFeature[], collapseToCity = false): GeocodeResult[] {
  return features.map((feature) => geocodeResultFromPelias(feature, undefined, collapseToCity));
}

/**
 * Reverse-geocodes a point (`GET /v1/reverse`).
 *
 * - Returns Pelias's nearest hit as is, however coarse: a county for a desert fix, an `ocean` at sea.
 * - An empty result is a normal answer; failures throw `PeliasError`.
 */
export async function reverse(
  lat: number,
  lon: number,
  options: {
    /** Preferred locales, most preferred first (see `toAcceptLanguage`). */
    locales?: readonly string[];
    /** Unused: accepted so reverse and `autocomplete` take the same options. */
    preferCity?: boolean;
    collapseToCity?: boolean;
    signal?: AbortSignal;
  } = {},
): Promise<{ results: GeocodeResult[]; features: PeliasFeature[] }> {
  const { locales = [], collapseToCity = false, signal } = options;

  if (!BASE_URL || !API_KEY) {
    throw new PeliasError("Geocoding is not configured.", undefined, "config");
  }

  const url = new URL("/v1/reverse", BASE_URL);
  url.searchParams.set("api_key", API_KEY);
  url.searchParams.set("point.lat", String(lat));
  url.searchParams.set("point.lon", String(lon));
  const lang = toAcceptLanguage(locales);
  if (lang) {
    url.searchParams.set("lang", lang);
  }

  const data = await fetchPelias(url, signal);
  const features = data.features ?? [];
  return {
    results: geocodeResultsFromPelias(features, collapseToCity),
    features,
  };
}

export interface AutocompleteOptions {
  /** Preferred locales, most preferred first (see `toAcceptLanguage`). */
  locales?: readonly string[];
  focus?: FocusPoint;
  /** Destination-search ranking: see `reorderPreferCity` and `capPreciseLayers`. Labels are unaffected. */
  preferCity?: boolean;
  /** Label every result by its containing city, for approximate locations such as a user's home. */
  collapseToCity?: boolean;
  signal?: AbortSignal;
}

/**
 * Forward-autocompletes against Geocode.earth. Returns the results, and the raw
 * features in provider order for telemetry. Throws `PeliasError` on failure.
 */
export async function autocomplete(
  text: string,
  options: AutocompleteOptions = {},
): Promise<{ results: GeocodeResult[]; features: PeliasFeature[] }> {
  const { locales = [], focus, preferCity = false, collapseToCity = false, signal } = options;

  if (!BASE_URL || !API_KEY) {
    throw new PeliasError("Geocoding is not configured.", undefined, "config");
  }

  const url = new URL("/v1/autocomplete", BASE_URL);
  url.searchParams.set("api_key", API_KEY);
  url.searchParams.set("text", text);
  const lang = toAcceptLanguage(locales);
  if (lang) {
    url.searchParams.set("lang", lang);
  }
  if (focus) {
    url.searchParams.set("focus.point.lat", String(focus.lat));
    url.searchParams.set("focus.point.lon", String(focus.lon));
  }

  const data = await fetchPelias(url, signal);
  const features = data.features ?? [];
  const ordered = preferCity ? capPreciseLayers(reorderPreferCity(features)) : features;
  const results = geocodeResultsFromPelias(ordered, collapseToCity);

  return {
    results: dedupeBySimplifiedName(results),
    features,
  };
}
