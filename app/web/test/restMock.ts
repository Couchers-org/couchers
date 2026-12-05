import { ResponseComposition, rest, RestContext, RestRequest } from "msw";
import { setupServer } from "msw/node";
import type { PeliasFeature, PeliasFeatureProperties } from "utils/pelias";

process.env = {
  ...process.env,
  NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL: "https://geocode.test",
  NEXT_PUBLIC_GEOCODE_EARTH_KEY: "test-key",
  NEXT_PUBLIC_NOMINATIM_URL: "https://nominatim.test/",
};

/** Geoservice requests (Geocode.earth and Nominatim) fail unless a test mocks them explicitly (see the mock* helpers below). */
const unmockedResponse = (_req: unknown, res: ResponseComposition, ctx: RestContext) =>
  res(ctx.status(500), ctx.text("Geoservice request not mocked in this test"));

const server = setupServer(
  rest.get(`${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/autocomplete`, unmockedResponse),
  rest.get(`${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/reverse`, unmockedResponse),
  rest.get(`${process.env.NEXT_PUBLIC_NOMINATIM_URL!}search`, unmockedResponse),
);

export const AUTOCOMPLETE_URL = `${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/autocomplete`;
export const REVERSE_URL = `${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/reverse`;
export const PLACE_URL = `${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/place`;
const NOMINATIM_SEARCH_URL = `${process.env.NEXT_PUBLIC_NOMINATIM_URL!}search`;

/** Throw from a `MockResponder` to make the mocked endpoint answer with this status and body. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(body);
    this.name = "HttpError";
  }
}

/** Computes the results a mocked endpoint returns for a request. It may inspect the request, or throw an `HttpError`. */
type MockResponder = (req: RestRequest) => unknown[];

/** Serves `respond`'s results as JSON, or the status and body of the `HttpError` it throws. */
const respondWith =
  (respond: MockResponder, toBody: (results: unknown[]) => unknown) =>
  (req: RestRequest, res: ResponseComposition, ctx: RestContext) => {
    try {
      return res(ctx.json(toBody(respond(req))));
    } catch (error) {
      if (error instanceof HttpError) {
        return res(ctx.status(error.status), ctx.text(error.message));
      }
      throw error;
    }
  };

/** Builds a Pelias feature for tests. Every property has a dummy default, so a test only spells out the ones it cares about. */
export type PeliasTestFeatureOverrides = {
  geometry?: PeliasFeature["geometry"];
  bbox?: PeliasFeature["bbox"];
  properties?: Partial<PeliasFeatureProperties>;
};
export const makePeliasTestFeature = (overrides: PeliasTestFeatureOverrides = {}): PeliasFeature => ({
  type: "Feature",
  geometry: overrides.geometry ?? { type: "Point", coordinates: [1.0, 2.0] },
  bbox: "bbox" in overrides ? overrides.bbox : [0.5, 1.5, 1.5, 2.5],
  properties: {
    gid: "test:locality:1",
    layer: "locality",
    label: "test city, test region, test country",
    name: "test city",
    locality: "test city",
    region: "test region",
    country: "test country",
    ...overrides.properties,
  },
});

/** Builds a Nominatim place for tests, with dummy defaults for what the test doesn't care about. */
export const makeNominatimTestPlace = (overrides: Record<string, unknown> = {}) => ({
  place_id: 1,
  display_name: "test city, test state, test country",
  lat: "1.0",
  lon: "2.0",
  boundingbox: ["1", "2", "3", "4"],
  importance: 0.5,
  address: { city: "test city", state: "test state", country: "test country" },
  ...overrides,
});

const featureCollection = (features: unknown[]) => ({ type: "FeatureCollection", features });

const mockPeliasEndpoint = (url: string, respond: MockResponder) =>
  server.use(rest.get(url, respondWith(respond, featureCollection)));

/**
 * One-line overrides of the geoservice endpoints. `respond` receives each request, so it can
 * assert on what was sent (e.g. `req.url.searchParams`), and returns the results to serve.
 */
export const mockPeliasAutocomplete = (respond: MockResponder) => mockPeliasEndpoint(AUTOCOMPLETE_URL, respond);

export const mockPeliasReverse = (respond: MockResponder) => mockPeliasEndpoint(REVERSE_URL, respond);

export const mockPeliasPlace = (respond: MockResponder) => mockPeliasEndpoint(PLACE_URL, respond);

/** The Pelias feature used by tests that need one recognisable result. */
export const TEST_CITY_LABEL = "test city, test county, test country";
export const TEST_CITY_FEATURE = makePeliasTestFeature({
  geometry: { type: "Point", coordinates: [1.0, 2.0] },
  bbox: [1, 1, 1, 1],
  properties: {
    gid: "whosonfirst:locality:1",
    label: TEST_CITY_LABEL,
    name: "test city",
    locality: "test city",
    region: undefined,
    country: "test country",
  },
});

/** The Nominatim result used by tests that need one recognisable fallback result. */
export const FALLBACK_CITY_LABEL = "fallback city, fallback state, fallback country";
export const FALLBACK_CITY_RESULT = makeNominatimTestPlace({
  display_name: FALLBACK_CITY_LABEL,
  address: { city: "fallback city", state: "fallback state", country: "fallback country" },
});

export const mockNominatimSearch = (respond: MockResponder) =>
  server.use(
    rest.get(
      NOMINATIM_SEARCH_URL,
      respondWith(respond, (results) => results),
    ),
  );

export const mockNominatimFailure = (status: number, body = "unavailable") =>
  mockNominatimSearch(() => {
    throw new HttpError(status, body);
  });

const stubGeolocation = (getCurrentPosition: (onSuccess: PositionCallback, onError: PositionErrorCallback) => void) => {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition },
  });
};

/** Stubs `navigator.geolocation` to succeed at the given coordinates. */
export const mockPosition = (latitude: number, longitude: number) =>
  stubGeolocation((onSuccess) => onSuccess({ coords: { latitude, longitude } } as GeolocationPosition));

/** Stubs `navigator.geolocation` to fail with the given error code (1 = permission denied). */
export const mockPositionError = (code = 1) =>
  stubGeolocation((_onSuccess, onError) => onError({ code, message: "nope" } as GeolocationPositionError));

export { rest, server };
