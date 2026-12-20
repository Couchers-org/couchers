import { useFeatureValue } from "@growthbook/growthbook-react";
import { logEvent } from "features/analytics";
import { useCallback, useEffect, useRef } from "react";
import type { GeocodeProvider } from "utils/geocode";
import type { GeocodeResult } from "utils/hooks";

/**
 * Diagnostics for location search, sent through the analytics event collector. Gated by the
 * `geocode_telemetry_enabled` flag, which defaults to on so telemetry survives a GrowthBook outage.
 * Raw query text is never logged (`GeolocationSearchInfo` already records it); only lengths and counts.
 */

/** Event names sent by this module. */
export const GeocodeEvent = {
  /** One per forward-search request, value = latency in ms. */
  Request: "geocode.request",
  /** A Geocode.earth outage switched to the fallback path. */
  Failover: "geocode.failover",
  /** Outcome of a "use my location" lookup, value = ms. */
  MyLocation: "geocode.my_location",
  /** One per widget interaction, from the first keystroke to its outcome, value = ms. */
  Session: "location_autocomplete.session",
  /** The user edited again soon after picking a result (likely a wrong pick). */
  Reselected: "location_autocomplete.reselected",
} as const;

type GeocodeEventType = (typeof GeocodeEvent)[keyof typeof GeocodeEvent];

type GeocodeTelemetry = (eventType: GeocodeEventType, properties?: Record<string, unknown>, value?: number) => void;

type SessionOutcome = "selected" | "used_my_location" | "cleared" | "abandoned" | "left_page";

interface SessionState {
  startedAt: number;
  keystrokes: number;
  finalQueryLength: number;
  resultsShown: number;
  emptyResultsSeen: number;
  errorsSeen: number;
  submitReopens: number;
}

interface UseLocationSearchSessionOptions {
  surface: string;
  provider: GeocodeProvider;
  results: GeocodeResult[] | undefined;
  error: string | undefined;
  isProviderUnavailable: boolean;
}

export const GEOCODE_TELEMETRY_FLAG = "geocode_telemetry_enabled";

// Editing again within this window after a selection counts as a reselection.
const RESELECT_WINDOW_MS = 10_000;

/** Returns a stable `logEvent` that is a no-op while the kill switch is off. */
export function useGeocodeTelemetry(): GeocodeTelemetry {
  const enabled = useFeatureValue(GEOCODE_TELEMETRY_FLAG, true);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  return useCallback((eventType, properties, value) => {
    if (enabledRef.current) {
      logEvent(eventType, properties, value);
    }
  }, []);
}

function sameResult(a: GeocodeResult, b: GeocodeResult) {
  return a === b || (a.peliasGid !== undefined && a.peliasGid === b.peliasGid) || a.simplifiedName === b.simplifiedName;
}

/**
 * Tracks one location-widget interaction and logs a `GeocodeEvent.Session` summary when it ends:
 * on selection, "use my location", clear, unmount or page unload.
 */
export function useLocationSearchSession({
  surface,
  provider,
  results,
  error,
  isProviderUnavailable,
}: UseLocationSearchSessionOptions) {
  const track = useGeocodeTelemetry();
  const sessionRef = useRef<SessionState | null>(null);
  const lastSelectedAtRef = useRef<number | null>(null);

  // Read at end time, so the callbacks below stay stable.
  const contextRef = useRef({ surface, provider, results });
  contextRef.current = { surface, provider, results };

  const end = useCallback(
    (outcome: SessionOutcome, selected?: GeocodeResult) => {
      const session = sessionRef.current;
      sessionRef.current = null;
      // Nothing typed: only a selection from a pre-filled list or "use my location" counts.
      if (!session && outcome !== "selected" && outcome !== "used_my_location") {
        return;
      }
      const { surface, provider, results } = contextRef.current;
      const now = performance.now();
      track(
        GeocodeEvent.Session,
        {
          surface,
          provider,
          mode: provider === "nominatim" ? "submit" : "typeahead",
          outcome,
          keystrokes: session?.keystrokes ?? 0,
          final_query_length: session?.finalQueryLength ?? 0,
          results_shown: session?.resultsShown ?? 0,
          empty_results_seen: session?.emptyResultsSeen ?? 0,
          errors_seen: session?.errorsSeen ?? 0,
          submit_reopens: session?.submitReopens ?? 0,
          selected_rank: selected && results ? results.findIndex((result) => sameResult(result, selected)) : null,
          result_count: results?.length ?? null,
        },
        session ? now - session.startedAt : 0,
      );
    },
    [track],
  );

  const onInput = useCallback(
    (value: string) => {
      const now = performance.now();
      const lastSelectedAt = lastSelectedAtRef.current;
      if (lastSelectedAt !== null) {
        lastSelectedAtRef.current = null;
        if (now - lastSelectedAt < RESELECT_WINDOW_MS) {
          track(
            GeocodeEvent.Reselected,
            { surface: contextRef.current.surface, provider: contextRef.current.provider },
            now - lastSelectedAt,
          );
        }
      }
      const session = sessionRef.current ?? {
        startedAt: now,
        keystrokes: 0,
        finalQueryLength: 0,
        resultsShown: 0,
        emptyResultsSeen: 0,
        errorsSeen: 0,
        submitReopens: 0,
      };
      session.keystrokes += 1;
      session.finalQueryLength = value.trim().length;
      sessionRef.current = session;
    },
    [track],
  );

  const onSelect = useCallback(
    (selected: GeocodeResult) => {
      end("selected", selected);
      lastSelectedAtRef.current = performance.now();
    },
    [end],
  );

  const onUseMyLocation = useCallback(() => {
    end("used_my_location");
    lastSelectedAtRef.current = performance.now();
  }, [end]);

  const onClear = useCallback(() => end("cleared"), [end]);

  const onSubmitReopen = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.submitReopens += 1;
    }
  }, []);

  useEffect(() => {
    if (sessionRef.current && results !== undefined) {
      sessionRef.current.resultsShown += 1;
      if (results.length === 0) {
        sessionRef.current.emptyResultsSeen += 1;
      }
    }
  }, [results]);

  useEffect(() => {
    if (sessionRef.current && (error || isProviderUnavailable)) {
      sessionRef.current.errorsSeen += 1;
    }
  }, [error, isProviderUnavailable]);

  // `pagehide`, not `visibilitychange`: it fires before the collector's final flush, and not on tab switch.
  useEffect(() => {
    const handlePageHide = () => end("left_page");
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      end("abandoned");
    };
  }, [end]);

  return { onInput, onSelect, onUseMyLocation, onClear, onSubmitReopen };
}
