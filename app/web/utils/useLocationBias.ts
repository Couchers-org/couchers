import { MutableRefObject, useEffect, useRef } from "react";
import type { FocusPoint } from "utils/pelias";

// A cached fix up to 30 minutes old is fine for city-level bias. Time out quickly so the first
// keystroke's query never waits on geolocation.
const GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  maximumAge: 30 * 60 * 1000,
  timeout: 5_000,
};

// Two decimals is ~1 km: enough for city-level bias, and limits what we disclose to the geocoder.
const COORDINATE_DECIMALS = 2;

function roundCoordinate(value: number): number {
  const factor = 10 ** COORDINATE_DECIMALS;
  return Math.round(value * factor) / factor;
}

/** Whether geolocation is already granted, so reading it shows no prompt. False when unsure. */
async function hasGeolocationPermission(): Promise<boolean> {
  if (!navigator.permissions?.query) {
    return false;
  }
  try {
    const status = await navigator.permissions.query({
      name: "geolocation",
    });
    return status.state === "granted";
  } catch {
    // Permission name unsupported by this browser.
    return false;
  }
}

/**
 * Silently reads the user's approximate location, used only as a soft ranking signal (`focus.point`).
 * Never prompts: it reads only when permission is already `granted`, and otherwise means no bias.
 * Returns a ref, not state, so a late position doesn't re-render the widget mid-typing.
 */
export default function useLocationBias(enabled: boolean): MutableRefObject<FocusPoint | undefined> {
  const focusRef = useRef<FocusPoint | undefined>(undefined);

  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !navigator.geolocation) {
      return;
    }

    let isCancelled = false;
    hasGeolocationPermission().then((isGranted) => {
      if (isCancelled || !isGranted) {
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (isCancelled) {
            return;
          }
          focusRef.current = {
            lat: roundCoordinate(position.coords.latitude),
            lon: roundCoordinate(position.coords.longitude),
          };
        },
        () => {
          // Unavailable, timed out or revoked: stay unbiased.
        },
        GEOLOCATION_OPTIONS,
      );
    });

    return () => {
      isCancelled = true;
    };
  }, [enabled]);

  return focusRef;
}
