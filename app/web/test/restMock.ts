import { ResponseComposition, rest, RestContext, RestRequest } from "msw";
import { setupServer } from "msw/node";

process.env = {
  ...process.env,
  NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL: "https://geocode.test",
  NEXT_PUBLIC_GEOCODE_EARTH_KEY: "test-key",
  NEXT_PUBLIC_NOMINATIM_URL: "https://nominatim.test/",
};

// By default every geoservice request fails, so a test only gets geocoding results
// by explicitly mocking them (see the mock* helpers below).
const unmockedResponse = (_req: unknown, res: ResponseComposition, ctx: RestContext) =>
  res(ctx.status(500), ctx.text("Geoservice request not mocked in this test"));

const server = setupServer(
  rest.get(`${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/autocomplete`, unmockedResponse),
  rest.get(`${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/reverse`, unmockedResponse),
  rest.get(`${process.env.NEXT_PUBLIC_NOMINATIM_URL!}search`, unmockedResponse),
);

export const AUTOCOMPLETE_URL = `${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/autocomplete`;
export const REVERSE_URL = `${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/reverse`;
const NOMINATIM_SEARCH_URL = `${process.env.NEXT_PUBLIC_NOMINATIM_URL!}search`;

type RequestInspector = (req: RestRequest) => void;

// Builds a Pelias feature for tests. Every property has a dummy default, so a test
// only spells out the ones it actually cares about.
export type PeliasTestFeatureOverrides = {
  geometry?: unknown;
  bbox?: unknown;
  properties?: Record<string, unknown>;
};
export const makePeliasTestFeature = (overrides: PeliasTestFeatureOverrides = {}) => ({
  type: "Feature",
  geometry: overrides.geometry ?? { type: "Point", coordinates: [2.3522, 48.8566] },
  bbox: "bbox" in overrides ? overrides.bbox : [2.224, 48.815, 2.47, 48.902],
  properties: {
    gid: "whosonfirst:locality:101751119",
    layer: "locality",
    label: "Paris, Île-de-France, France",
    name: "Paris",
    locality: "Paris",
    region: "Île-de-France",
    country: "France",
    ...overrides.properties,
  },
});

// Builds a Nominatim place for tests, with dummy defaults for what the test doesn't care about.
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

// One-line overrides of the geoservice endpoints. `onRequest` receives each request
// (e.g. `req.url.searchParams`), for asserting on what was sent.
export const mockPeliasAutocomplete = (features: unknown[] = [], onRequest?: RequestInspector) =>
  server.use(
    rest.get(AUTOCOMPLETE_URL, (req, res, ctx) => {
      onRequest?.(req);
      return res(ctx.json(featureCollection(features)));
    }),
  );

export const mockPeliasReverse = (features: unknown[] = [], onRequest?: RequestInspector) =>
  server.use(
    rest.get(REVERSE_URL, (req, res, ctx) => {
      onRequest?.(req);
      return res(ctx.json(featureCollection(features)));
    }),
  );

// The Pelias feature returned by `mockPeliasTestCity`.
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

// Makes Pelias autocomplete return a single result, labelled TEST_CITY_LABEL.
export const mockPeliasTestCity = (onRequest?: RequestInspector) =>
  mockPeliasAutocomplete([TEST_CITY_FEATURE], onRequest);

// The Nominatim result returned by `mockNominatimFallbackCity`.
export const FALLBACK_CITY_LABEL = "fallback city, fallback state, fallback country";
export const FALLBACK_CITY_RESULT = makeNominatimTestPlace({
  display_name: FALLBACK_CITY_LABEL,
  address: { city: "fallback city", state: "fallback state", country: "fallback country" },
});

// Makes Nominatim search return a single result, labelled FALLBACK_CITY_LABEL.
export const mockNominatimFallbackCity = (onRequest?: RequestInspector) =>
  mockNominatimSearch([FALLBACK_CITY_RESULT], onRequest);

export const mockPeliasFailure = (status: number, body = "unavailable", url = AUTOCOMPLETE_URL) =>
  server.use(rest.get(url, (_req, res, ctx) => res(ctx.status(status), ctx.text(body))));

export const mockNominatimSearch = (results: unknown[] = [], onRequest?: RequestInspector) =>
  server.use(
    rest.get(NOMINATIM_SEARCH_URL, (req, res, ctx) => {
      onRequest?.(req);
      return res(ctx.json(results));
    }),
  );

export const mockNominatimFailure = (status: number, body = "unavailable") =>
  mockPeliasFailure(status, body, NOMINATIM_SEARCH_URL);

const stubGeolocation = (getCurrentPosition: (onSuccess: PositionCallback, onError: PositionErrorCallback) => void) => {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition },
  });
};

// Stubs navigator.geolocation to succeed at the given coordinates.
export const mockPosition = (latitude: number, longitude: number) =>
  stubGeolocation((onSuccess) => onSuccess({ coords: { latitude, longitude } } as GeolocationPosition));

// Stubs navigator.geolocation to fail with the given error code (1 = permission denied).
export const mockPositionError = (code = 1) =>
  stubGeolocation((_onSuccess, onError) => onError({ code, message: "nope" } as GeolocationPositionError));

export { rest, server };
