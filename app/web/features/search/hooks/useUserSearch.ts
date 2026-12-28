import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { makeSearchQueryId } from "features/analytics/searchAttribution";
import { RpcError } from "grpc-web";
import { UserSearchV2Res } from "proto/search_pb";
import { useRef } from "react";
import { service } from "service";

import { FilterOptions } from "../SearchPage";
import { MapSearchState } from "../state/mapSearchReducers";

/** A 0-based, end-exclusive [startIndex, endIndex[ range of results. */
export interface ResultsRange {
  startIndex: number;
  endIndex: number;
}

// TEMP: matches the temporary page size in service/search.ts. Set back to 100 before merging.
const PAGE_SIZE = 5;

export const calculateCurrentRange = ({
  pageIndex,
  totalFilteredItems,
}: {
  pageIndex: number;
  totalFilteredItems: number;
}): ResultsRange => {
  const startIndex = Math.min(pageIndex * PAGE_SIZE, totalFilteredItems);
  return { startIndex, endIndex: Math.min(startIndex + PAGE_SIZE, totalFilteredItems) };
};

export function useUserSearch(searchParams: FilterOptions, mapSearchState: MapSearchState) {
  const meetsSearchCriteria =
    mapSearchState.hasActiveFilters ||
    mapSearchState.search.bbox !== undefined ||
    mapSearchState.search.query !== undefined ||
    mapSearchState.shouldSearchByUserId;

  const { error, data, isLoading, isFetching, fetchNextPage, fetchPreviousPage } = useInfiniteQuery<
    UserSearchV2Res.AsObject,
    RpcError
  >({
    queryKey: ["userSearch", searchParams],
    queryFn: ({ pageParam }) => service.search.userSearchV2(searchParams, pageParam as string | undefined),
    initialPageParam: undefined,
    placeholderData: keepPreviousData,
    getNextPageParam: (lastPage) => lastPage.nextPageToken || undefined,
    enabled: meetsSearchCriteria,
  });

  const { pageIndex } = mapSearchState;
  const currentPage = data?.pages[pageIndex];

  // React-query will keep the previously fetched data in the cache, so return undefined if we don't meet the search criteria
  const users = !meetsSearchCriteria ? undefined : currentPage?.resultsList || [];

  /** We don't have a previousPageToken on the backend, so for now we deterine
   *  if we have a previous page by checking if the current page is greater than 0
   *  and if the previous page has a nextPageToken.
   */
  const hasPreviousPage = (users ?? []).length > 0 && data?.pages[pageIndex - 1] !== undefined;

  const hasNextPage = (users ?? []).length > 0 && currentPage?.nextPageToken !== "";

  const totalFilteredItems = data?.pages[0]?.totalItems ?? 0;
  // everyone in the area before filters; 0 when the backend can't count it (e.g. keyword searches)
  const totalUnfilteredItems = data?.pages[0]?.totalUnfilteredItems ?? 0;

  const bfcSearchId = currentPage?.bfcSearchId || null;

  const currentRange = calculateCurrentRange({ pageIndex, totalFilteredItems });

  // Rolls when filters/bbox/query change, stays put across pagination within
  // the same intent. searchParams keeps a stable reference across pagination.
  const searchQueryIdRef = useRef<string | null>(null);
  const prevSearchParamsRef = useRef<FilterOptions | null>(null);
  if (searchQueryIdRef.current === null || prevSearchParamsRef.current !== searchParams) {
    prevSearchParamsRef.current = searchParams;
    searchQueryIdRef.current = makeSearchQueryId();
  }
  const searchQueryId = searchQueryIdRef.current;

  return {
    error,
    users,
    isLoading: isLoading || isFetching,
    hasNextPage,
    hasPreviousPage,
    fetchNextPage,
    fetchPreviousPage,
    currentRange,
    totalFilteredItems,
    totalUnfilteredItems,
    searchQueryId,
    bfcSearchId,
  };
}
