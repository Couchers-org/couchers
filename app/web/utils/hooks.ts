import { Coordinates } from "features/search/utils/constants";
import { LngLat } from "maplibre-gl";
import { useRouter } from "next/router";
import Sentry from "platform/sentry";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { service } from "service";
import { filterDuplicatePlaces, NominatimPlace, simplifyPlaceDisplayName } from "utils/nominatim";

// Locations having one of these keys are considered non-regions.
// https://nominatim.org/release-docs/latest/api/Output/#addressdetails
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

function useIsClient() {
  const [isClient, setIsClient] = useState(false);
  useEffect(() => setIsClient(true), []);
  return isClient;
}

/** A geographic rectangle. */
export interface GeocodeBbox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

/** Convert to the `[minLon, minLat, maxLon, maxLat]` `Coordinates` used by search state and URLs. */
export function bboxToCoordinates({ minLon, minLat, maxLon, maxLat }: GeocodeBbox): Coordinates {
  return [minLon, minLat, maxLon, maxLat];
}

export interface GeocodeResult {
  /**
   * Stable provider id (Pelias `gid`). Consumed by the storage stories
   * (re: issue #10160); the homepage widget only needs the label + bbox.
   */
  id?: string;
  /**
   * Full display name. For a venue with a known street address, this is the
   * venue name plus that address (Pelias's own label omits it) — see
   * `withVenueStreetAddress` in `utils/pelias.ts`.
   */
  name: string;
  simplifiedName: string;
  location: LngLat;
  bbox: GeocodeBbox;
  isRegion?: boolean;
}

const NOMINATIM_URL = process.env.NEXT_PUBLIC_NOMINATIM_URL;

const useGeocodeQuery = () => {
  const {
    i18n: { languages: locales },
  } = useTranslation();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [results, setResults] = useState<GeocodeResult[] | undefined>(undefined);

  const query = useCallback(
    async (value: string) => {
      if (!value) {
        return;
      }
      setIsLoading(true);
      setError(undefined);
      setResults(undefined);

      // Refer to https://nominatim.org/release-docs/latest/api/Search/
      const queryArgs = new URLSearchParams({
        format: "jsonv2",
        q: value,
        addressdetails: "1", // include a breakdown of the address into elements
        "accept-language": locales.join(","),
      });

      const url = `${NOMINATIM_URL!}search?${queryArgs}`;
      const fetchOptions = {
        headers: {
          Accept: "application/json",
        },
        method: "GET",
      };
      try {
        const startTime = performance.now();
        const response = await fetch(url, fetchOptions);

        if (!response.ok) throw Error(await response.text());

        const nominatimResults: NominatimPlace[] = await response.json();

        if (nominatimResults.length === 0) {
          setResults([]);
        } else {
          const filteredResults = filterDuplicatePlaces(nominatimResults);
          const formattedResults = filteredResults.map((result) => {
            // Nominatim's boundingbox order is [minLat, maxLat, minLon, maxLon]
            const [minLat, maxLat, minLon, maxLon] = result["boundingbox"].map(Number);

            return {
              location: new LngLat(Number(result["lon"]), Number(result["lat"])),
              name: result["display_name"],
              simplifiedName: simplifyPlaceDisplayName(result),
              isRegion: !nonRegionKeys.some((k) => k in result.address),
              bbox: { minLon, minLat, maxLon, maxLat },
            };
          });
          service.bugs.geolocationSearchInfo({
            searchString: value,
            nominatimResultJson: JSON.stringify(nominatimResults),
            formattedResultJson: JSON.stringify(formattedResults),
            durationMs: performance.now() - startTime,
          });

          setResults(formattedResults);
        }
      } catch (e) {
        Sentry.captureException(e, {
          tags: {
            hook: "useGeocodeQuery",
          },
        });
        setError(e instanceof Error ? e.message : "");
      }
      setIsLoading(false);
    },
    [locales, setError, setIsLoading, setResults],
  );

  return { isLoading, error, results, query };
};

function useUnsavedChangesWarning({
  isDirty,
  isSubmitted,
  warningMessage,
}: {
  isDirty: boolean;
  isSubmitted: boolean;
  warningMessage: string;
}) {
  const router = useRouter();
  // https://github.com/vercel/next.js/issues/2694#issuecomment-732990201
  useEffect(() => {
    const handleWindowClose = (e: BeforeUnloadEvent) => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = warningMessage;
      return;
    };
    const handleBrowseAway = () => {
      if (!isDirty || isSubmitted) return;
      // Note: window.confirm() shows browser's default "The page at [url] says:" title
      // This cannot be customized as next.js pages router does not offer useBlocker hook
      if (window.confirm(warningMessage)) return;
      router.events.emit("routeChangeError");
      throw Error("Cancelled due to unsaved changes");
    };
    window.addEventListener("beforeunload", handleWindowClose);
    router.events.on("routeChangeStart", handleBrowseAway);
    return () => {
      window.removeEventListener("beforeunload", handleWindowClose);
      router.events.off("routeChangeStart", handleBrowseAway);
    };
  }, [isDirty, router.events, isSubmitted, warningMessage]);
}

export { useGeocodeQuery, useIsClient, useUnsavedChangesWarning };
