import { act, renderHook } from "@testing-library/react";
import { ReactNode } from "react";

import { MapSearchProvider, useMapSearchDispatch } from "./mapSearchContext";
import { mapSearchActionTypes } from "./mapSearchReducers";
import { useSearchFilters } from "./useSearchFilters";

const LOCAL_QUERY = "board games";
const APPLIED_QUERY = "climbing";

const wrapper = ({ children }: { children: ReactNode }) => (
  <MapSearchProvider initialBbox={undefined} initialLocationName={undefined} initialFilters={{}}>
    {children}
  </MapSearchProvider>
);

describe("useSearchFilters", () => {
  it("overwrites local edits when the applied filters change", () => {
    const { result } = renderHook(() => ({ filters: useSearchFilters(), dispatch: useMapSearchDispatch() }), {
      wrapper,
    });

    act(() => result.current.filters.updateFilter({ query: LOCAL_QUERY }));
    expect(result.current.filters.filters.query).toBe(LOCAL_QUERY);

    act(() =>
      result.current.dispatch({
        type: mapSearchActionTypes.SET_FILTERS,
        payload: { ...result.current.filters.filters, query: APPLIED_QUERY },
      }),
    );

    expect(result.current.filters.filters.query).toBe(APPLIED_QUERY);
  });
});
