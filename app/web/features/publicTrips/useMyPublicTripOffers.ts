import { useInfiniteQuery } from "@tanstack/react-query";
import { messageThreadsListKey } from "features/queryKeys";
import { RpcError } from "grpc-web";
import { ListMessageThreadsRes, MessageThreadCategory } from "proto/conversations_pb";
import { HostRequest } from "proto/requests_pb";
import { useEffect } from "react";
import { service } from "service";

const OFFERS_PAGE_SIZE = 50;

/** Invitations on the viewer's own public trips, by trip id. Loads every page so each trip's list is complete. */
export default function useMyPublicTripOffers(enabled: boolean) {
  const query = useInfiniteQuery<ListMessageThreadsRes.AsObject, RpcError>({
    // its own key under the message threads lists, so it refreshes with them but doesn't share the tab's pages
    queryKey: [...messageThreadsListKey("public-trips"), "byTrip"],
    queryFn: ({ pageParam }) =>
      service.conversations.listMessageThreads({
        categories: [MessageThreadCategory.MESSAGE_THREAD_CATEGORY_MY_PUBLIC_TRIPS],
        pageToken: pageParam as string | undefined,
        pageSize: OFFERS_PAGE_SIZE,
      }),
    getNextPageParam: (lastPage) => lastPage.nextPageToken || undefined,
    initialPageParam: undefined,
    enabled,
  });

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const offersByTrip = new Map<number, HostRequest.AsObject[]>();
  for (const page of query.data?.pages ?? []) {
    for (const thread of page.threadsList) {
      const offer = thread.hostRequest;
      if (!offer?.publicTripId) continue;
      offersByTrip.set(offer.publicTripId, [...(offersByTrip.get(offer.publicTripId) ?? []), offer]);
    }
  }

  return {
    // undefined until every page is in, so a trip never shows a partial list
    offersByTrip: query.data && !hasNextPage ? offersByTrip : undefined,
    error: query.error,
  };
}
