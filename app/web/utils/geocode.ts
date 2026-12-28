import type { GeocodeResult } from "utils/hooks";
import * as nominatim from "utils/nominatim";
import type { FocusPoint } from "utils/pelias";
import { autocomplete, PeliasError } from "utils/pelias";

/**
 * Provider selection for forward geocoding.
 *
 * - Geocode.earth (Pelias) is primary. Nominatim is the fallback on an outage or
 *   exhausted plan, so search degrades instead of breaking.
 * - Nominatim is never queried as-you-type (OSM usage policy): on an outage a
 *   typeahead widget switches to submit mode, and only a submit may query it.
 * - Fallback results carry no `peliasGid`. A surface that persists the gid passes
 *   `requirePeliasGid: true` to use Pelias only, with no fallback.
 */

export type GeocodeProvider = "pelias" | "nominatim";

/**
 * `auto` uses Pelias and falls back to Nominatim on an outage. `pelias` and
 * `nominatim` force one provider, for degradation that isn't a clean error, such
 * as Geocode.earth answering 200 with useless results.
 */
export type ProviderSetting = "auto" | GeocodeProvider;

/** Resolves a raw flag or env value to a provider setting, defaulting to `nominatim`. */
export function normalizeProviderSetting(raw: unknown): ProviderSetting {
  return raw === "pelias" || raw === "nominatim" || raw === "auto" ? raw : "nominatim";
}

/**
 * Whether Geocode.earth has failed over during this page session. Module-scoped
 * so a newly mounted widget doesn't rediscover the outage. Only used in `auto`
 * mode, so forcing `pelias` can recover without a reload.
 */
let hasFailedOver = false;

/** Test-only: forget the session-scoped failover state. */
export function resetFailoverState() {
  hasFailedOver = false;
}

/** Whether to skip Geocode.earth: Nominatim is forced, or auto mode already knows Pelias is down. */
function shouldSkipPelias(requirePeliasGid: boolean, setting: ProviderSetting): boolean {
  if (requirePeliasGid) {
    return false;
  }
  return setting === "nominatim" || (setting === "auto" && hasFailedOver);
}

/** The provider a widget should start on. A surface that requires a Pelias gid always uses Pelias. */
export function initialProvider(requirePeliasGid: boolean, setting: ProviderSetting): GeocodeProvider {
  return shouldSkipPelias(requirePeliasGid, setting) ? "nominatim" : "pelias";
}

/**
 * Whether a failure means the provider is unavailable (no status, 402, 403, 408,
 * 429 or 5xx), as opposed to a bad request that would fail identically elsewhere.
 */
export function isOutageError(error: unknown): boolean {
  if (!(error instanceof PeliasError)) {
    return false;
  }
  const { status } = error;
  if (status === undefined) {
    return true;
  }
  return status >= 500 || [402, 403, 408, 429].includes(status);
}

export interface GeocodeSearchOptions {
  /**
   * Whether the caller stores the result by its Pelias gid. If so, only Pelias is
   * used: an outage throws, and a forced `nominatim` setting is ignored.
   */
  requirePeliasGid: boolean;
  /** The provider mode, from GrowthBook or the env default. */
  providerSetting: ProviderSetting;
  /** Whether to reach Nominatim through our own proxy, from the `nominatim_proxy_enabled` flag. */
  nominatimViaProxy: boolean;
  /** The user's preferred locales, most preferred first, typically `i18n.languages`. */
  locales: readonly string[];
  preferCity?: boolean;
  /** Only affects Pelias. */
  collapseToCity?: boolean;
  /** Soft ranking bias toward the user's approximate location. Only affects Pelias. */
  focus?: FocusPoint;
  signal?: AbortSignal;
  /** Whether this is an as-you-type search. Those never query Nominatim, whose usage policy forbids it. */
  isTypeahead: boolean;
}

export interface GeocodeSearchResult {
  results: GeocodeResult[];
  provider: GeocodeProvider;
  /** Raw provider payloads, for `GeolocationSearchInfo` telemetry. */
  peliasFeatures?: unknown[];
  nominatimPlaces?: unknown[];
  /** The Pelias failure that triggered the fallback, if any. */
  fallbackCause?: PeliasError;
  /** Pelias is down and a typeahead search can't use Nominatim: the widget should switch to submit mode. */
  awaitingSubmit?: boolean;
}

async function viaNominatim(text: string, options: GeocodeSearchOptions): Promise<GeocodeSearchResult> {
  const { results, places } = await nominatim.search(text, {
    viaProxy: options.nominatimViaProxy,
    locales: options.locales,
    signal: options.signal,
  });
  return { results, provider: "nominatim", nominatimPlaces: places };
}

function deferNominatim(fallbackCause?: PeliasError): GeocodeSearchResult {
  return { results: [], provider: "nominatim", fallbackCause, awaitingSubmit: true };
}

/**
 * Forward search on the active provider, falling back to Nominatim on a Pelias
 * outage unless the caller requires a Pelias gid.
 *
 * - An aborted request is never treated as an outage.
 * - A typeahead search never queries Nominatim: on an outage it returns
 *   `awaitingSubmit`, and the next non-typeahead search may use Nominatim.
 */
export async function geocodeSearch(text: string, options: GeocodeSearchOptions): Promise<GeocodeSearchResult> {
  const { requirePeliasGid, providerSetting: setting, isTypeahead } = options;

  if (shouldSkipPelias(requirePeliasGid, setting)) {
    return isTypeahead ? deferNominatim() : viaNominatim(text, options);
  }

  try {
    const { results, features } = await autocomplete(text, {
      locales: options.locales,
      preferCity: options.preferCity,
      collapseToCity: options.collapseToCity,
      focus: options.focus,
      signal: options.signal,
    });
    return { results, provider: "pelias", peliasFeatures: features };
  } catch (error) {
    if (requirePeliasGid) {
      throw error;
    }
    if (setting === "pelias" || options.signal?.aborted) {
      throw error;
    }
    if (!isOutageError(error)) {
      throw error;
    }
    hasFailedOver = true;
    if (isTypeahead) {
      return deferNominatim(error as PeliasError);
    }
    const result = await viaNominatim(text, options);
    return { ...result, fallbackCause: error as PeliasError };
  }
}
