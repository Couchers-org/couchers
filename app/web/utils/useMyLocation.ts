import { useTranslation } from "next-i18next";
import Sentry from "platform/sentry";
import { useCallback, useRef, useState } from "react";
import { GeocodeEvent, useGeocodeTelemetry } from "utils/geocodeTelemetry";
import type { GeocodeResult } from "utils/hooks";
import { PeliasError, reverse } from "utils/pelias";

// Longer timeout than the silent bias read: the user is waiting on a spinner.
const GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 60_000,
  timeout: 15_000,
};

export interface UseMyLocationOptions {
  /** Always show the containing city. For approximate locations and destination searches. */
  collapseToCity?: boolean;
}

export interface UseMyLocationResult {
  /** Ask for the position and resolve it to a place, or `undefined` with `error` set. */
  getMyLocation: () => Promise<GeocodeResult | undefined>;
  isLoading: boolean;
  error: string | undefined;
  /** Clear the error and ignore any lookup in flight. Call when the user starts typing. */
  reset: () => void;
}

/**
 * The explicit "use my location" action: asks for the device position (prompting if needed)
 * and reverse-geocodes it. Failures give a message and never block typing.
 */
export default function useMyLocation({ collapseToCity = false }: UseMyLocationOptions = {}): UseMyLocationResult {
  const { t, i18n } = useTranslation("global");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  // Ignore a slow in-flight lookup once a newer click supersedes it.
  const latestRequestIdRef = useRef(0);
  const track = useGeocodeTelemetry();

  // Also supersedes any lookup in flight, so a late answer can't overwrite what the user typed.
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
      // Full precision, unlike the bias read: a rounded point could resolve to the wrong street or city.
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
      // Provider or network failure.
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
