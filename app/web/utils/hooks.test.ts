import { act, renderHook, waitFor } from "@testing-library/react";
import { LngLat } from "maplibre-gl";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import {
  FALLBACK_CITY_LABEL,
  FALLBACK_CITY_RESULT,
  HttpError,
  mockNominatimSearch,
  mockPeliasAutocomplete,
  rest,
  server,
  TEST_CITY_FEATURE,
  TEST_CITY_LABEL,
} from "test/restMock";
import { resetFailoverState } from "utils/geocode";

import { useGeocodeQuery } from "./hooks";

describe("useGeocodeQuery hook", () => {
  beforeAll(() => {
    server.listen();
  });
  afterEach(() => {
    server.resetHandlers();
    resetFailoverState();
  });
  afterAll(() => {
    server.close();
  });

  it("works with expected loading state and result", async () => {
    mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
    const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });
    expect(result.current).toMatchObject({
      isLoading: false,
      error: undefined,
      results: undefined,
      query: expect.anything(),
      clear: expect.anything(),
    });
    await act(() => result.current.query("test"));
    await waitFor(() => {
      expect(result.current).toMatchObject({
        isLoading: false,
        error: undefined,
        results: [
          {
            name: TEST_CITY_LABEL,
            location: expect.any(LngLat),
            simplifiedName: "test city, test country",
          },
        ],
        query: expect.anything(),
      });
    });
  });

  it("clears previous results when a new query starts", async () => {
    const firstCity = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [1.0, 2.0] },
          bbox: [1, 1, 1, 1],
          properties: {
            gid: "whosonfirst:locality:1",
            layer: "locality",
            label: "first city, first country",
            name: "first city",
            locality: "first city",
            country: "first country",
          },
        },
      ],
    };
    const secondCity = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: { type: "Point", coordinates: [3.0, 4.0] },
          bbox: [3, 3, 3, 3],
          properties: {
            gid: "whosonfirst:locality:2",
            layer: "locality",
            label: "second city, second country",
            name: "second city",
            locality: "second city",
            country: "second country",
          },
        },
      ],
    };

    let resolveSecond: ((value: unknown) => void) | undefined;
    const secondResponseGate = new Promise((resolve) => {
      resolveSecond = resolve;
    });

    server.use(
      rest.get(`${process.env.NEXT_PUBLIC_GEOCODE_EARTH_BASE_URL!}/v1/autocomplete`, async (req, res, ctx) => {
        const text = req.url.searchParams.get("text");
        if (text === "first") {
          return res(ctx.json(firstCity));
        }
        // Hold the second response so we can assert results were cleared.
        await secondResponseGate;
        return res(ctx.json(secondCity));
      }),
    );

    const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });
    await act(() => result.current.query("first"));
    await waitFor(() => {
      expect(result.current.results?.[0].simplifiedName).toBe("first city, first country");
    });

    let secondQueryPromise: Promise<void>;
    act(() => {
      secondQueryPromise = result.current.query("second");
    });

    // Stale first-query hits must be gone before the second response lands.
    await waitFor(() => {
      expect(result.current.isLoading).toBe(true);
      expect(result.current.results).toBeUndefined();
    });

    await act(async () => {
      resolveSecond?.(undefined);
      await secondQueryPromise;
    });

    await waitFor(() => {
      expect(result.current.results).toEqual([
        expect.objectContaining({
          simplifiedName: "second city, second country",
        }),
      ]);
    });
  });

  it("clear() drops results and cancels in-flight work", async () => {
    mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
    const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });
    await act(() => result.current.query("test"));
    await waitFor(() => {
      expect(result.current.results).toBeDefined();
    });

    act(() => {
      result.current.clear();
    });

    expect(result.current).toMatchObject({
      isLoading: false,
      error: undefined,
      results: undefined,
    });
  });

  it.each([
    ["fr", "fr,en;q=0.9"],
    ["pt-BR", "pt-BR,pt;q=0.9,en;q=0.8"],
  ])("forwards the i18n.languages chain for %s to the provider as %s", async (language, expectedLang) => {
    const originalLanguage = i18n.language;
    let requestedLang: string | null = null;
    mockPeliasAutocomplete((req) => {
      requestedLang = req.url.searchParams.get("lang");
      return [];
    });

    await act(() => i18n.changeLanguage(language));
    const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });
    await act(() => result.current.query("test"));

    await waitFor(() => {
      expect(requestedLang).toBe(expectedLang);
    });

    await act(() => i18n.changeLanguage(originalLanguage));
  });

  it("gives correct error result", async () => {
    // 400 is a bad request, not an outage — it must surface as an error rather
    // than fall back to Nominatim.
    mockPeliasAutocomplete(() => {
      throw new HttpError(400, "Generic error");
    });
    const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });
    expect(result.current).toMatchObject({
      isLoading: false,
      error: undefined,
      results: undefined,
      query: expect.anything(),
      provider: "pelias",
    });

    await act(() => result.current.query("test"));

    await waitFor(() => {
      expect(result.current).toMatchObject({
        isLoading: false,
        error: "Generic error",
        results: undefined,
        query: expect.anything(),
        provider: "pelias",
      });
    });
  });

  describe("Geocode.earth outage fallback", () => {
    const failPelias = (status: number) =>
      mockPeliasAutocomplete(() => {
        throw new HttpError(status, "provider unavailable");
      });

    it.each([500, 503, 429, 402])("switches to Nominatim submit mode on a %i without querying it", async (status) => {
      failPelias(status);
      let nominatimRequests = 0;
      mockNominatimSearch(() => {
        nominatimRequests += 1;
        return [];
      });
      const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });

      await act(() => result.current.query("test"));

      await waitFor(() => {
        expect(result.current.provider).toBe("nominatim");
      });
      expect(result.current.error).toBeUndefined();
      expect(result.current.results).toBeUndefined();
      expect(nominatimRequests).toBe(0);
    });

    it("queries Nominatim only after switching to submit mode", async () => {
      failPelias(500);
      // Spelled out here because the assertions below depend on these coordinates.
      mockNominatimSearch(() => [
        { ...FALLBACK_CITY_RESULT, lat: "4.0", lon: "3.0", boundingbox: ["1", "2", "3", "4"] },
      ]);
      const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });

      await act(() => result.current.query("test"));
      await waitFor(() => {
        expect(result.current.provider).toBe("nominatim");
      });
      expect(result.current.results).toBeUndefined();

      await act(() => result.current.query("test"));

      await waitFor(() => {
        expect(result.current.results).toHaveLength(1);
      });
      expect(result.current.results?.[0].peliasGid).toBeUndefined();
      expect(result.current.results).toEqual([
        {
          name: FALLBACK_CITY_LABEL,
          simplifiedName: FALLBACK_CITY_LABEL,
          location: new LngLat(3.0, 4.0),
          bbox: { minLon: 3, minLat: 1, maxLon: 4, maxLat: 2 },
          isRegion: false,
        },
      ]);
    });

    it("stays on the fallback provider once it has been used", async () => {
      failPelias(500);
      mockNominatimSearch(() => [FALLBACK_CITY_RESULT]);
      const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });

      await act(() => result.current.query("test"));
      await waitFor(() => {
        expect(result.current.provider).toBe("nominatim");
      });

      // Geocode.earth recovers, but the provider must not flip back mid-session.
      mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
      await act(() => result.current.query("test again"));

      await waitFor(() => {
        expect(result.current.results).toHaveLength(1);
      });
      expect(result.current.provider).toBe("nominatim");
    });

    it("fails closed when the caller does not allow fallback", async () => {
      failPelias(503);
      const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: true }), { wrapper });

      await act(() => result.current.query("test"));

      await waitFor(() => {
        expect(result.current.isProviderUnavailable).toBe(true);
      });
      expect(result.current.results).toBeUndefined();
      expect(result.current.provider).toBe("pelias");
      // The raw provider text is not a user-facing message; the consumer
      // translates `isProviderUnavailable` instead.
      expect(result.current.error).toBeUndefined();
    });

    it("reports a bad request as an error even when fallback is disallowed", async () => {
      failPelias(400);
      const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: true }), { wrapper });

      await act(() => result.current.query("test"));

      await waitFor(() => {
        expect(result.current.error).toBe("provider unavailable");
      });
      expect(result.current.isProviderUnavailable).toBe(false);
    });

    it("clears the unavailable state when a later query succeeds", async () => {
      failPelias(503);
      const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: true }), { wrapper });

      await act(() => result.current.query("test"));
      await waitFor(() => {
        expect(result.current.isProviderUnavailable).toBe(true);
      });

      mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
      await act(() => result.current.query("test again"));

      await waitFor(() => {
        expect(result.current.results).toHaveLength(1);
      });
      expect(result.current.isProviderUnavailable).toBe(false);
    });

    it("surfaces an error when the fallback provider also fails", async () => {
      failPelias(500);
      mockNominatimSearch(() => {
        throw new HttpError(500, "fallback down");
      });
      const { result } = renderHook(() => useGeocodeQuery({ requirePeliasGid: false }), { wrapper });

      await act(() => result.current.query("test"));
      await waitFor(() => {
        expect(result.current.provider).toBe("nominatim");
      });

      await act(() => result.current.query("test"));

      await waitFor(() => {
        expect(result.current.error).toBe("fallback down");
      });
      expect(result.current.results).toBeUndefined();
    });
  });
});
