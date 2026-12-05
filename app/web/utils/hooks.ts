import { useFeatureValue } from "@growthbook/growthbook-react";
import { Coordinates } from "features/search/utils/constants";
import { LngLat } from "maplibre-gl";
import { useRouter } from "next/router";
import Sentry from "platform/sentry";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { service } from "service";
import {
  GeocodeProvider,
  geocodeSearch,
  initialProvider,
  isOutageError,
  normalizeProviderSetting,
} from "utils/geocode";
import useLocationBias from "utils/useLocationBias";
import useProfileLocationBias from "utils/useProfileLocationBias";

function useIsClient() {
  const [isClient, setIsClient] = useState(false);
  useEffect(() => setIsClient(true), []);
  return isClient;
}

/**
 * A geographic rectangle. `maxLon < minLon` is valid and means the box wraps
 * across the antimeridian.
 */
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
  /** Pelias `gid`. Unset for results that did not come from Pelias. */
  peliasGid?: string;
  /** Full display name, including a venue's street address when known. */
  name: string;
  /** Compact label for dropdowns, e.g. "Paris, Île-de-France, France". */
  simplifiedName: string;
  location: LngLat;
  bbox: GeocodeBbox;
  isRegion?: boolean;
}

interface GeocodeQueryOptions {
  /** Pass `true` where the location is saved by its Pelias gid: Nominatim fallback is disabled there. */
  requirePeliasGid: boolean;
  /** Rank cities above neighbourhoods, venues and addresses. For destination searches. */
  preferCity?: boolean;
  /** Always show the containing city, never the exact place. For approximate locations like a user's home. */
  collapseToCity?: boolean;
  /**
   * Ranks results nearer the user's approximate location higher. The position
   * comes from the browser when it will give it to us without a prompt (see
   * `utils/useLocationBias.ts`), and otherwise falls back to the logged-in
   * user's profile location (`utils/useProfileLocationBias.ts`). It is a soft
   * signal only — distant places are still returned, and searches run unbiased
   * whenever neither source has anything.
   */
  biasToUserLocation?: boolean;
}

/**
 * Forward-geocoding autocomplete: Geocode.earth (Pelias), falling back to Nominatim on an outage.
 * Safe to call on every keystroke: it aborts the previous request and ignores stale responses.
 *
 * `provider` stays on "nominatim" once it falls back. Typeahead widgets must switch to
 * submit-on-demand then, since Nominatim is never queried as-you-type.
 */
const useGeocodeQuery = (options: GeocodeQueryOptions) => {
  const { requirePeliasGid } = options;
  const preferCity = options.preferCity ?? false;
  const collapseToCity = options.collapseToCity ?? false;
  const biasToUserLocation = options.biasToUserLocation ?? false;
  const focusRef = useLocationBias(biasToUserLocation);
  const profileFocus = useProfileLocationBias(biasToUserLocation);
  const { i18n } = useTranslation();

  // The GrowthBook flag wins; the env var is only the default when the flag is missing.
  const envDefault = normalizeProviderSetting(process.env.NEXT_PUBLIC_GEOCODE_DEFAULT_PROVIDER);
  const providerSetting = normalizeProviderSetting(useFeatureValue("geocode_provider", envDefault));

  const nominatimViaProxy = useFeatureValue("nominatim_proxy_enabled", false);

  const [provider, setProvider] = useState<GeocodeProvider>(() => initialProvider(requirePeliasGid, providerSetting));
  const providerRef = useRef(provider);
  providerRef.current = provider;

  // True when the provider is down and no fallback is allowed (as opposed to a failed query).
  const [isProviderUnavailable, setIsProviderUnavailable] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [results, setResults] = useState<GeocodeResult[] | undefined>(undefined);

  // Used to abort the in-flight request and to discard responses from superseded queries.
  const abortControllerRef = useRef<AbortController | null>(null);
  const latestRequestIdRef = useRef(0);

  // Abort any in-flight request and reset results.
  const clear = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    latestRequestIdRef.current += 1;
    setResults(undefined);
    setError(undefined);
    setIsProviderUnavailable(false);
    setIsLoading(false);
  }, [setError, setIsLoading, setIsProviderUnavailable, setResults]);

  // Reset the sticky provider when the flag changes (e.g. GrowthBook finishes loading).
  const providerSettingRef = useRef(providerSetting);
  useEffect(() => {
    if (providerSettingRef.current === providerSetting) {
      return;
    }
    providerSettingRef.current = providerSetting;
    clear();
    setProvider(initialProvider(requirePeliasGid, providerSetting));
  }, [requirePeliasGid, clear, providerSetting, setProvider]);

  // Abort any in-flight request when the widget unmounts.
  useEffect(() => () => abortControllerRef.current?.abort(), []);

  const query = useCallback(
    async (value: string) => {
      if (!value) {
        clear();
        return;
      }

      abortControllerRef.current?.abort();
      const abortController = new AbortController();
      abortControllerRef.current = abortController;
      const requestId = ++latestRequestIdRef.current;

      setIsLoading(true);
      setError(undefined);
      setIsProviderUnavailable(false);
      setResults(undefined);

      const startTime = performance.now();
      const focus = biasToUserLocation ? (focusRef.current ?? profileFocus) : undefined;
      try {
        const {
          results: formattedResults,
          provider: usedProvider,
          peliasFeatures,
          nominatimPlaces,
          fallbackCause,
          awaitingSubmit,
        } = await geocodeSearch(value, {
          requirePeliasGid,
          providerSetting,
          nominatimViaProxy,
          locales: i18n.languages,
          preferCity,
          collapseToCity,
          // Read at request time, not render time: the fix may land between
          // keystrokes, and an early query simply falls back to the profile.
          focus,
          signal: abortController.signal,
          // Read from the ref so an in-flight typeahead sees a failover recorded by a sibling request.
          isTypeahead: providerRef.current !== "nominatim",
        });

        // Superseded by a newer query.
        if (requestId !== latestRequestIdRef.current) {
          return;
        }

        if (usedProvider === "nominatim") {
          setProvider("nominatim");
          if (fallbackCause) {
            Sentry.captureException(fallbackCause, {
              tags: {
                hook: "useGeocodeQuery",
                geocodeFallback: "nominatim",
              },
            });
          }
        }

        if (awaitingSubmit) {
          // Mode switch only: no results yet, wait for the user to submit.
          return;
        }

        service.bugs.geolocationSearchInfo({
          searchString: value,
          nominatimResultJson: JSON.stringify(
            usedProvider === "nominatim" ? (nominatimPlaces ?? []) : (peliasFeatures ?? []),
          ),
          formattedResultJson: JSON.stringify(formattedResults),
          durationMs: performance.now() - startTime,
        });

        setResults(formattedResults);
      } catch (e) {
        // Aborted by a newer query or clear(), not an error.
        if (abortController.signal.aborted) {
          return;
        }
        Sentry.captureException(e, {
          tags: {
            hook: "useGeocodeQuery",
          },
        });
        // Show a "try again shortly" message instead of the raw error.
        if (requirePeliasGid && isOutageError(e)) {
          setIsProviderUnavailable(true);
        } else {
          setError(e instanceof Error ? e.message : "");
        }
      } finally {
        if (requestId === latestRequestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [
      requirePeliasGid,
      biasToUserLocation,
      clear,
      collapseToCity,
      focusRef,
      i18n.languages,
      nominatimViaProxy,
      preferCity,
      profileFocus,
      providerSetting,
      setError,
      setIsLoading,
      setIsProviderUnavailable,
      setProvider,
      setResults,
    ],
  );

  return {
    isLoading,
    error,
    results,
    query,
    clear,
    provider,
    isProviderUnavailable,
  };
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
