import { Coordinates } from "features/search/utils/constants";
import { LngLat } from "maplibre-gl";
import { toAcceptLanguage } from "utils/acceptLanguage";
import type { GeocodeResult } from "utils/hooks";

/**
 * Client for the public Nominatim (OpenStreetMap) instance, the fallback for
 * Geocode.earth (see `utils/geocode.ts`). OSM's usage policy forbids as-you-type
 * use, so only call it for an explicit submit.
 */

/** Address keys that mark a place as more specific than a region. See https://nominatim.org/release-docs/latest/api/Output/#addressdetails */
const nonRegionKeys = [
  "municipality",
  "city",
  "town",
  "village",
  "city_district",
  "district",
  "borough",
  "suburb",
  "subdivision",
];

const NOMINATIM_URL = process.env.NEXT_PUBLIC_NOMINATIM_URL;
const PROXY_URL = process.env.NEXT_PUBLIC_GEOCODE_PROXY_URL;

/** Every Nominatim request failure, mirroring `PeliasError`. */
export class NominatimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NominatimError";
  }
}

export interface NominatimPlace {
  address: {
    [city: string]: string;
    state_district: string;
    state: string;
    postcode: string;
    country: string;
    country_code: string;
  };
  boundingbox: Coordinates;
  category: string;
  display_name: string;
  icon: string;
  importance: number;
  lat: string;
  licence: string;
  lon: string;
  osm_type: string;
  osm_id: string;
  place_id: number;
  place_rank: number;
  type: string;
}

export const simplifyPlaceDisplayName = (place: NominatimPlace) => {
  const addressParts: Array<string> = [];

  // Primary locality (city/town level)
  const primaryLocality =
    place.address.city ||
    place.address.town ||
    place.address.village ||
    place.address.municipality ||
    place.address.hamlet;

  if (primaryLocality) {
    addressParts.push(primaryLocality);
  }

  // Administrative region (state/province level)
  const adminRegion = place.address.state || place.address.province || place.address.state_district;

  if (adminRegion) {
    addressParts.push(adminRegion);
  }

  // Country
  if (place.address.country) {
    addressParts.push(place.address.country);
  }

  // TODO(#10374): Make resilient to localized separators
  return addressParts.join(", ");
};

export const filterDuplicatePlaces = (places: NominatimPlace[] = []) => {
  const deduplicatedPlaces = places.reduce(
    (previousRecord, currentPlace) => {
      const importance = currentPlace.importance ?? 0;
      const displayName = simplifyPlaceDisplayName(currentPlace);

      return previousRecord[displayName]?.importance >= importance
        ? previousRecord
        : { ...previousRecord, [displayName]: currentPlace };
    },
    {} as Record<string, NominatimPlace>,
  );

  return Object.values(deduplicatedPlaces);
};

/** Maps a Nominatim place to a `GeocodeResult`. */
export const geocodeResultFromNominatim = (place: NominatimPlace): GeocodeResult => {
  // Nominatim's boundingbox is [minLat, maxLat, minLon, maxLon], as strings.
  const [minLat, maxLat, minLon, maxLon] = place.boundingbox.map(Number);

  return {
    location: new LngLat(Number(place.lon), Number(place.lat)),
    name: place.display_name,
    simplifiedName: simplifyPlaceDisplayName(place),
    isRegion: !nonRegionKeys.some((key) => key in place.address),
    bbox: { minLon, minLat, maxLon, maxLat },
  };
};

/** The URL of a Nominatim endpoint, on our own proxy if `viaProxy` is set and the environment has one. */
export function nominatimUrl(viaProxy: boolean, path: string): URL {
  if (viaProxy && PROXY_URL) {
    return new URL(`/nominatim/${path}`, PROXY_URL);
  }
  if (!NOMINATIM_URL) {
    throw new NominatimError("Fallback geocoding is not configured.");
  }
  return new URL(path, NOMINATIM_URL);
}

export interface SearchOptions {
  viaProxy: boolean;
  /** Preferred locales, most preferred first, sent as `accept-language`. */
  locales?: readonly string[];
  signal?: AbortSignal;
}

/** Searches Nominatim. Returns the results and the raw places, and throws `NominatimError` on failure. */
export async function search(
  value: string,
  options: SearchOptions,
): Promise<{ results: GeocodeResult[]; places: NominatimPlace[] }> {
  const { viaProxy, locales = [], signal } = options;

  const url = nominatimUrl(viaProxy, "search");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("q", value);
  url.searchParams.set("addressdetails", "1");
  const acceptLanguage = toAcceptLanguage(locales);
  if (acceptLanguage) {
    url.searchParams.set("accept-language", acceptLanguage);
  }

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    throw new NominatimError(error instanceof Error ? error.message : "Geocoding request failed.");
  }

  if (!response.ok) {
    throw new NominatimError(await response.text());
  }

  const places: NominatimPlace[] = await response.json();

  return {
    results: filterDuplicatePlaces(places).map(geocodeResultFromNominatim),
    places,
  };
}
