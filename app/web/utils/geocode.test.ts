import {
  AUTOCOMPLETE_URL,
  FALLBACK_CITY_RESULT,
  HttpError,
  mockNominatimSearch,
  mockPeliasAutocomplete,
  rest,
  server,
  TEST_CITY_FEATURE,
} from "test/restMock";

import type { ProviderSetting } from "./geocode";

const loadGeocode = async () => {
  jest.resetModules();
  // PeliasError comes from the same fresh module graph, so `instanceof` inside
  // geocode.ts matches the errors these tests construct.
  const [geocode, pelias] = await Promise.all([import("./geocode"), import("./pelias")]);
  return { ...geocode, PeliasError: pelias.PeliasError };
};

const searchOpts = (providerSetting: ProviderSetting = "auto", requirePeliasGid = false, isTypeahead = true) => ({
  requirePeliasGid,
  providerSetting,
  nominatimViaProxy: false,
  locales: ["en"],
  isTypeahead,
});

describe("geocodeSearch", () => {
  beforeAll(() => {
    server.listen();
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });

  describe("normalizeProviderSetting", () => {
    it("keeps known values", async () => {
      const { normalizeProviderSetting } = await loadGeocode();
      expect(normalizeProviderSetting("auto")).toBe("auto");
      expect(normalizeProviderSetting("pelias")).toBe("pelias");
      expect(normalizeProviderSetting("nominatim")).toBe("nominatim");
    });

    it("defaults unknown or missing values to nominatim", async () => {
      const { normalizeProviderSetting } = await loadGeocode();
      expect(normalizeProviderSetting(undefined)).toBe("nominatim");
      expect(normalizeProviderSetting("bogus")).toBe("nominatim");
    });
  });

  describe("initialProvider", () => {
    it("starts on Geocode.earth in auto mode", async () => {
      const { initialProvider } = await loadGeocode();
      expect(initialProvider(false, "auto")).toBe("pelias");
    });

    it("honours a forced provider", async () => {
      const { initialProvider } = await loadGeocode();
      expect(initialProvider(false, "pelias")).toBe("pelias");
      expect(initialProvider(false, "nominatim")).toBe("nominatim");
    });

    it("stays on Geocode.earth when the caller requires a Pelias gid, even if Nominatim is forced", async () => {
      const { initialProvider } = await loadGeocode();
      expect(initialProvider(true, "nominatim")).toBe("pelias");
    });

    it("starts on Nominatim in auto mode once Geocode.earth has failed over, unless Pelias is forced", async () => {
      mockPeliasAutocomplete(() => {
        throw new HttpError(503, "gateway down");
      });
      const { geocodeSearch, initialProvider } = await loadGeocode();

      await geocodeSearch("test", searchOpts("auto"));

      expect(initialProvider(false, "auto")).toBe("nominatim");
      expect(initialProvider(false, "pelias")).toBe("pelias");
    });
  });

  describe("isOutageError", () => {
    it.each([undefined, 500, 502, 503, 402, 403, 408, 429])("treats status %s as an outage", async (status) => {
      const { isOutageError, PeliasError } = await loadGeocode();
      expect(isOutageError(new PeliasError("nope", status))).toBe(true);
    });

    it.each([400, 404, 422])("treats status %i as a bad request", async (status) => {
      const { isOutageError, PeliasError } = await loadGeocode();
      expect(isOutageError(new PeliasError("nope", status))).toBe(false);
    });

    it("ignores errors from other sources", async () => {
      const { isOutageError } = await loadGeocode();
      expect(isOutageError(new Error("nope"))).toBe(false);
    });
  });

  describe("with the default (auto) setting", () => {
    it("uses Geocode.earth when it is available", async () => {
      mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
      const { geocodeSearch } = await loadGeocode();

      const { provider, results, peliasFeatures } = await geocodeSearch("test", searchOpts());

      expect(provider).toBe("pelias");
      expect(results[0].peliasGid).toBe(TEST_CITY_FEATURE.properties.gid);
      expect(peliasFeatures).toHaveLength(1);
    });

    it("does not query Nominatim on the outage request; a later search does", async () => {
      mockPeliasAutocomplete(() => {
        throw new HttpError(503, "gateway down");
      });
      let nominatimRequests = 0;
      mockNominatimSearch(() => {
        nominatimRequests += 1;
        return [];
      });
      const { geocodeSearch } = await loadGeocode();

      const first = await geocodeSearch("test", searchOpts());

      expect(first.provider).toBe("nominatim");
      expect(first.awaitingSubmit).toBe(true);
      expect(first.results).toEqual([]);
      expect(first.fallbackCause?.message).toBe("gateway down");
      expect(nominatimRequests).toBe(0);

      const second = await geocodeSearch("test", searchOpts("auto", false, false));

      expect(second.provider).toBe("nominatim");
      expect(second.awaitingSubmit).toBeUndefined();
      expect(nominatimRequests).toBe(1);
    });

    it("rethrows a bad request instead of falling back", async () => {
      mockPeliasAutocomplete(() => {
        throw new HttpError(400, "bad query");
      });
      const { geocodeSearch } = await loadGeocode();

      await expect(geocodeSearch("test", searchOpts())).rejects.toThrow("bad query");
    });

    it("does not fall back when the caller aborted the request", async () => {
      const controller = new AbortController();
      server.use(
        rest.get(AUTOCOMPLETE_URL, async (_req, res, ctx) => {
          controller.abort();
          return res(ctx.status(503));
        }),
      );
      let fallbackRequests = 0;
      mockNominatimSearch(() => {
        fallbackRequests += 1;
        return [];
      });
      const { geocodeSearch } = await loadGeocode();

      await expect(
        geocodeSearch("test", {
          ...searchOpts(),
          signal: controller.signal,
        }),
      ).rejects.toThrow();
      expect(fallbackRequests).toBe(0);
    });

    it("does not query Nominatim when Geocode.earth is not configured", async () => {
      const proxyUrl = process.env.NEXT_PUBLIC_GEOCODE_PROXY_URL;
      process.env.NEXT_PUBLIC_GEOCODE_PROXY_URL = "";
      let nominatimRequests = 0;
      mockNominatimSearch(() => {
        nominatimRequests += 1;
        return [];
      });
      const { geocodeSearch } = await loadGeocode();

      const { provider, awaitingSubmit } = await geocodeSearch("test", searchOpts());

      expect(provider).toBe("nominatim");
      expect(awaitingSubmit).toBe(true);
      expect(nominatimRequests).toBe(0);
      process.env.NEXT_PUBLIC_GEOCODE_PROXY_URL = proxyUrl;
    });
  });

  describe("when the caller does not allow fallback", () => {
    const countFallbackRequests = () => {
      const counter = { count: 0 };
      mockNominatimSearch(() => {
        counter.count += 1;
        return [];
      });
      return counter;
    };

    it("throws on an outage instead of falling back", async () => {
      mockPeliasAutocomplete(() => {
        throw new HttpError(503, "gateway down");
      });
      const fallback = countFallbackRequests();
      const { geocodeSearch } = await loadGeocode();

      await expect(geocodeSearch("test", searchOpts("auto", true))).rejects.toThrow("gateway down");
      expect(fallback.count).toBe(0);
    });

    it("refuses the forced nominatim setting rather than serving id-less results", async () => {
      mockPeliasAutocomplete(() => {
        throw new HttpError(503, "gateway down");
      });
      const fallback = countFallbackRequests();
      const { geocodeSearch } = await loadGeocode();

      await expect(geocodeSearch("test", searchOpts("nominatim", true))).rejects.toThrow("gateway down");
      expect(fallback.count).toBe(0);
    });

    it("still serves Geocode.earth results normally", async () => {
      mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
      const { geocodeSearch } = await loadGeocode();

      const { provider, results } = await geocodeSearch("test", searchOpts("auto", true));

      expect(provider).toBe("pelias");
      expect(results[0].peliasGid).toBe(TEST_CITY_FEATURE.properties.gid);
    });
  });

  describe("when a provider is forced", () => {
    it("starts on Nominatim and never calls Geocode.earth", async () => {
      mockNominatimSearch(() => [FALLBACK_CITY_RESULT]);
      let peliasRequests = 0;
      mockPeliasAutocomplete(() => {
        peliasRequests += 1;
        return [];
      });
      const { geocodeSearch } = await loadGeocode();

      const { provider } = await geocodeSearch("test", searchOpts("nominatim", false, false));

      expect(provider).toBe("nominatim");
      expect(peliasRequests).toBe(0);
    });

    it("defers Nominatim on a typeahead search instead of querying it", async () => {
      let nominatimRequests = 0;
      mockNominatimSearch(() => {
        nominatimRequests += 1;
        return [];
      });
      const { geocodeSearch } = await loadGeocode();

      const { provider, awaitingSubmit } = await geocodeSearch("test", searchOpts("nominatim"));

      expect(provider).toBe("nominatim");
      expect(awaitingSubmit).toBe(true);
      expect(nominatimRequests).toBe(0);
    });

    it("does not fall back when pinned to Geocode.earth", async () => {
      mockPeliasAutocomplete(() => {
        throw new HttpError(503, "gateway down");
      });
      let fallbackRequests = 0;
      mockNominatimSearch(() => {
        fallbackRequests += 1;
        return [];
      });
      const { geocodeSearch } = await loadGeocode();

      await expect(geocodeSearch("test", searchOpts("pelias"))).rejects.toThrow("gateway down");
      expect(fallbackRequests).toBe(0);
    });

    it("ignores session failover when the setting is later forced to pelias", async () => {
      mockPeliasAutocomplete(() => {
        throw new HttpError(503, "gateway down");
      });
      let peliasRequests = 0;
      let nominatimRequests = 0;
      server.use(
        rest.get(AUTOCOMPLETE_URL, (_req, res, ctx) => {
          peliasRequests += 1;
          return res(ctx.status(503), ctx.text("gateway down"));
        }),
      );
      mockNominatimSearch(() => {
        nominatimRequests += 1;
        return [];
      });
      const { geocodeSearch } = await loadGeocode();

      await geocodeSearch("test", searchOpts("auto"));
      expect(nominatimRequests).toBe(0);

      await expect(geocodeSearch("test", searchOpts("pelias"))).rejects.toThrow("gateway down");
      expect(peliasRequests).toBeGreaterThan(0);
      expect(nominatimRequests).toBe(0);
    });

    it("treats an unrecognised setting as nominatim", async () => {
      mockNominatimSearch(() => [FALLBACK_CITY_RESULT]);
      let peliasRequests = 0;
      mockPeliasAutocomplete(() => {
        peliasRequests += 1;
        return [];
      });
      const { geocodeSearch, normalizeProviderSetting } = await loadGeocode();
      const setting = normalizeProviderSetting("bogus");

      expect(setting).toBe("nominatim");
      const { provider } = await geocodeSearch("test", searchOpts(setting, false, false));

      expect(provider).toBe("nominatim");
      expect(peliasRequests).toBe(0);
    });
  });
});
