import { act, renderHook } from "@testing-library/react";
import { HostingStatus } from "proto/api_pb";
import { ReactNode } from "react";
import { BERLIN_BBOX } from "test/fixtures/searchAreas";
import { GeocodeResult } from "utils/hooks";

import { MAX_MAP_ZOOM_LEVEL_FOR_SEARCH } from "../utils/constants";
import { countActiveFilters } from "../utils/mapUtils";
import { MapSearchProvider, useMapSearchDispatch, useMapSearchState } from "./mapSearchContext";
import { initialState, mapSearchActionTypes, mapSearchReducer } from "./mapSearchReducers";

const berlin: GeocodeResult = {
  name: "Berlin, Germany",
  simplifiedName: "Berlin",
  location: { lng: 13.4, lat: 52.5 } as GeocodeResult["location"],
  bbox: { minLon: BERLIN_BBOX[0], minLat: BERLIN_BBOX[1], maxLon: BERLIN_BBOX[2], maxLat: BERLIN_BBOX[3] },
};

describe("mapSearchReducer SET_FILTERS", () => {
  it("persists acceptsPets when set to true", () => {
    const state = mapSearchReducer(initialState, {
      type: mapSearchActionTypes.SET_FILTERS,
      payload: { acceptsPets: true },
    });

    expect(state.filters.acceptsPets).toBe(true);
    expect(state.hasActiveFilters).toBe(true);
  });

  it("normalizes acceptsPets false back to undefined", () => {
    const withPets = mapSearchReducer(initialState, {
      type: mapSearchActionTypes.SET_FILTERS,
      payload: { acceptsPets: true },
    });

    const state = mapSearchReducer(withPets, {
      type: mapSearchActionTypes.SET_FILTERS,
      payload: { acceptsPets: false },
    });

    expect(state.filters.acceptsPets).toBeUndefined();
  });
});

describe("mapSearchReducer", () => {
  describe("the searched place's name, for the results line", () => {
    const searched = mapSearchReducer(initialState, {
      type: mapSearchActionTypes.SET_SEARCH_INPUT_VALUE,
      payload: { location: berlin, center: [13.4, 52.5], zoom: 10 },
    });

    it("is kept after searching a place", () => {
      expect(searched.uiOnly.placeName).toBe("Berlin");
    });

    it("is dropped when searching a different map area", () => {
      const state = mapSearchReducer(searched, {
        type: mapSearchActionTypes.SET_MAP_QUERY_AREA,
        payload: { bbox: [0, 0, 1, 1], zoom: 12, didCrossSearchThreshold: false },
      });

      expect(state.uiOnly.placeName).toBeUndefined();
    });

    it("is dropped when the location search is cleared", () => {
      const state = mapSearchReducer(searched, {
        type: mapSearchActionTypes.CLEAR_SEARCH_INPUT_VALUE,
        payload: { bbox: BERLIN_BBOX },
      });

      expect(state.uiOnly.placeName).toBeUndefined();
    });
  });

  describe("after searching a location and then clearing it", () => {
    const searched = mapSearchReducer(initialState, {
      type: mapSearchActionTypes.SET_SEARCH_INPUT_VALUE,
      payload: { location: berlin, center: [13.4, 52.5], zoom: 10 },
    });

    const cleared = mapSearchReducer(searched, {
      type: mapSearchActionTypes.CLEAR_SEARCH_INPUT_VALUE,
      payload: { bbox: BERLIN_BBOX },
    });

    it("sets up a location search", () => {
      expect(searched.search.bbox).toEqual(BERLIN_BBOX);
      expect(searched.hasActiveFilters).toBe(true);
    });

    it("clears the searched area", () => {
      expect(cleared.search.bbox).toBeUndefined();
      expect(cleared.search.query).toBeUndefined();
    });

    it("restores the filters the location search had defaulted on", () => {
      expect(cleared.filters).toEqual(initialState.filters);
    });

    it("reports no active filters, so no search is performed", () => {
      expect(cleared.hasActiveFilters).toBe(false);
    });
  });
});

describe("mapSearchReducer keyword filter", () => {
  const searched = mapSearchReducer(initialState, {
    type: mapSearchActionTypes.SET_SEARCH_INPUT_VALUE,
    payload: { location: berlin, center: [13.4, 52.5], zoom: 10 },
  });

  const withKeyword = mapSearchReducer(searched, {
    type: mapSearchActionTypes.SET_FILTERS,
    payload: { query: "  climbing " },
  });

  it("searches within the place already searched", () => {
    expect(withKeyword.search.bbox).toEqual(searched.search.bbox);
    expect(withKeyword.uiOnly.placeName).toBe("Berlin");
  });

  it("trims the keyword", () => {
    expect(withKeyword.filters.query).toBe("climbing");
  });

  it("counts as an active filter", () => {
    expect(countActiveFilters(withKeyword.filters, initialState.filters)).toBe(
      countActiveFilters(searched.filters, initialState.filters) + 1,
    );
  });

  it("is cleared by a blank keyword", () => {
    const cleared = mapSearchReducer(withKeyword, {
      type: mapSearchActionTypes.SET_FILTERS,
      payload: { query: "   " },
    });

    expect(cleared.filters.query).toBeUndefined();
  });

  it("is cleared with the other filters", () => {
    const reset = mapSearchReducer(withKeyword, { type: mapSearchActionTypes.RESET_FILTERS });

    expect(reset.filters.query).toBeUndefined();
  });

  it("is kept when searching a new place", () => {
    const moved = mapSearchReducer(withKeyword, {
      type: mapSearchActionTypes.SET_SEARCH_INPUT_VALUE,
      payload: { location: berlin, center: [13.4, 52.5], zoom: 10 },
    });

    expect(moved.filters.query).toBe("climbing");
  });
});

describe("mapSearchReducer SET_MAP_QUERY_AREA", () => {
  const zoomIn = (state: typeof initialState) =>
    mapSearchReducer(state, {
      type: mapSearchActionTypes.SET_MAP_QUERY_AREA,
      payload: { bbox: BERLIN_BBOX, zoom: MAX_MAP_ZOOM_LEVEL_FOR_SEARCH, didCrossSearchThreshold: true },
    });

  const zoomOut = (state: typeof initialState) =>
    mapSearchReducer(state, {
      type: mapSearchActionTypes.SET_MAP_QUERY_AREA,
      payload: { bbox: undefined, zoom: MAX_MAP_ZOOM_LEVEL_FOR_SEARCH - 1 },
    });

  const withUserFilters = mapSearchReducer(initialState, {
    type: mapSearchActionTypes.SET_FILTERS,
    payload: { hostingStatus: [HostingStatus.HOSTING_STATUS_CANT_HOST], acceptsPets: true },
  });

  it("applies the default hosting filter when zooming in with none set, without hiding empty profiles", () => {
    const state = zoomIn(initialState);

    expect(state.filters.hostingStatus).toEqual([
      HostingStatus.HOSTING_STATUS_CAN_HOST,
      HostingStatus.HOSTING_STATUS_MAYBE,
    ]);
    expect(state.filters.showEmptyProfile).toBeUndefined();
  });

  it("keeps the user's hosting status when zooming in", () => {
    const state = zoomIn(withUserFilters);

    expect(state.filters.hostingStatus).toEqual([HostingStatus.HOSTING_STATUS_CANT_HOST]);
  });

  it("keeps the user's filters when zooming back out", () => {
    const state = zoomOut(zoomIn(withUserFilters));

    expect(state.filters.hostingStatus).toEqual([HostingStatus.HOSTING_STATUS_CANT_HOST]);
    expect(state.filters.acceptsPets).toBe(true);
    expect(state.hasActiveFilters).toBe(true);
    expect(state.search.bbox).toBeUndefined();
  });

  it("drops the default filters when zooming back out", () => {
    const state = zoomOut(zoomIn(initialState));

    expect(state.filters).toEqual(initialState.filters);
    expect(state.hasActiveFilters).toBe(false);
  });
});

// The URL query seeds sparse filters, e.g. `{}` for a plain /search visit
describe("MapSearchProvider seeded from an empty URL query", () => {
  it("reports no active filters after searching a location and clearing it", () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MapSearchProvider initialBbox={undefined} initialLocationName={undefined} initialFilters={{}}>
        {children}
      </MapSearchProvider>
    );

    const { result } = renderHook(() => ({ state: useMapSearchState(), dispatch: useMapSearchDispatch() }), {
      wrapper,
    });

    expect(result.current.state.hasActiveFilters).toBe(false);

    act(() =>
      result.current.dispatch({
        type: mapSearchActionTypes.SET_SEARCH_INPUT_VALUE,
        payload: { location: berlin, center: [13.4, 52.5], zoom: 10 },
      }),
    );

    expect(result.current.state.hasActiveFilters).toBe(true);

    act(() =>
      result.current.dispatch({
        type: mapSearchActionTypes.CLEAR_SEARCH_INPUT_VALUE,
        payload: { bbox: BERLIN_BBOX },
      }),
    );

    expect(result.current.state.search.bbox).toBeUndefined();
    expect(result.current.state.hasActiveFilters).toBe(false);
  });
});
