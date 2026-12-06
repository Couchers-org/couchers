import { useTranslation } from "next-i18next";
import Sentry from "platform/sentry";
import { useCallback, useRef, useState } from "react";
import { GeocodeEvent, useGeocodeTelemetry } from "utils/geocodeTelemetry";
import type { GeocodeResult } from "utils/hooks";
import { PeliasError, reverse } from "utils/pelias";

// The GPS fix itself. Longer timeout than the silent bias passive read: the user is
// waiting on a spinner and expects a real answer, not a best-effort skip.
const GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 60_000,
  timeout: 15_000,
};

export interface UseMyLocationOptions {
  /**
   * Force the label to the containing city/locality regardless of what
   * matched. For approximate-location fields (a user's home) where the
   * precise hit must never be shown. Destination-search fields (those that rank
   * cities first as you type) pass it too: "where I am" there means the city,
   * not the nearest street address.
   */
  collapseToCity?: boolean;
}

export interface UseMyLocationResult {
  /**
   * Ask for the position and resolve it. Resolves to the place, or undefined if
   * anything went wrong (in which case `error` holds a translated message).
   */
  getMyLocation: () => Promise<GeocodeResult | undefined>;
  isLoading: boolean;
  error: string | undefined;
  /**
   * Clear the error and drop any lookup still in flight, so its result is never
   * applied. Call it when the user starts typing.
   */
  reset: () => void;
}

/**
 * The explicit "use my location" action — ask for the device position, then
 * reverse-geocode it into the same `GeocodeResult` shape forward search produces.
 *
 * The deliberate counterpart to the silent bias ([useLocationBias]): here the
 * permission prompt is expected, because the user asked for it, and every failure
 * mode gets a message. It never blocks manual entry — on any error the caller's
 * field stays exactly as editable as it was, which is this story's acceptance note.
 *
 * Whatever the provider returns is accepted, including coarse (`county`,
 * `localadmin`) results in sparse areas and `ocean` at sea — the point the user is
 * standing on is the answer, and Pelias's own ~1km coarse fallback covers the
 * "GPS in a desert" case. Only a genuinely empty response has nothing to fill in.
 */
export default function useMyLocation({ collapseToCity = false }: UseMyLocationOptions = {}): UseMyLocationResult {
  const { t, i18n } = useTranslation("global");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  // Ignore a slow in-flight lookup once a newer click supersedes it.
  const latestRequestIdRef = useRef(0);
  const track = useGeocodeTelemetry();

  // Called when the user moves on (typing in the field). That also supersedes a
  // lookup still in flight: otherwise its late answer would overwrite what they
  // just typed.
  const reset = useCallback(() => {
    latestRequestIdRef.current += 1;
    setIsLoading(false);
    setError(undefined);
  }, []);

  const getMyLocation = useCallback(async () => {
    const requestId = ++latestRequestIdRef.current;
    const isStale = () => requestId !== latestRequestIdRef.current;
    const startTime = performance.now();
    const trackOutcome = (outcome: string, properties: Record<string, unknown> = {}) =>
      track(GeocodeEvent.MyLocation, { outcome, ...properties }, performance.now() - startTime);

    setError(undefined);

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      trackOutcome("unsupported");
      setError(t("use_my_location.unsupported_error"));
      return undefined;
    }

    setIsLoading(true);
    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, GEOLOCATION_OPTIONS);
      });

      if (isStale()) {
        return undefined;
      }
      // Full-precision coordinates, unlike the silent bias (rounded to about 1 km):
      // the user explicitly asked to be located, and a rounded point could resolve
      // to the wrong street or even the wrong city.
      const { results } = await reverse(position.coords.latitude, position.coords.longitude, {
        locales: i18n.languages,
        collapseToCity,
      });

      if (isStale()) {
        return undefined;
      }
      if (results.length === 0) {
        trackOutcome("no_result");
        setError(t("use_my_location.no_address_error"));
        return undefined;
      }
      trackOutcome("ok");
      return results[0];
    } catch (caught) {
      if (isStale()) {
        return undefined;
      }
      // GeolocationPositionError is not an Error, so it is matched by shape.
      if (
        caught &&
        typeof caught === "object" &&
        "code" in caught &&
        typeof (caught as GeolocationPositionError).code === "number"
      ) {
        const { code } = caught as GeolocationPositionError;
        trackOutcome(code === 1 ? "denied" : code === 3 ? "timeout" : "position_unavailable");
        setError(
          code === 1 /* PERMISSION_DENIED */
            ? t("use_my_location.permission_denied_error")
            : t("use_my_location.position_unavailable_error"),
        );
        return undefined;
      }
      // A provider/network failure: report it, and tell the user to type instead.
      trackOutcome("lookup_failed", {
        status: caught instanceof PeliasError ? (caught.status ?? null) : null,
        error_kind: caught instanceof PeliasError ? caught.kind : "other",
      });
      Sentry.captureException(caught, { tags: { hook: "useMyLocation" } });
      setError(t("use_my_location.lookup_failed_error"));
      return undefined;
    } finally {
      if (!isStale()) {
        setIsLoading(false);
      }
    }
  }, [collapseToCity, i18n.languages, t, track]);

  return { getMyLocation, isLoading, error, reset };
}
