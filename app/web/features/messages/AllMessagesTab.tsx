import { useFeatureValue } from "@growthbook/growthbook-react";
import { ExpandMoreRounded } from "@mui/icons-material";
import { Chip, List, Menu, MenuItem, styled } from "@mui/material";
import { useInfiniteQuery } from "@tanstack/react-query";
import Alert from "components/Alert";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import NotificationBadge from "components/NotificationBadge";
import PullToRefresh from "components/PullToRefresh";
import { messageFilterToRequest } from "features/messages/constants";
import GroupChatListItem from "features/messages/groupchats/GroupChatListItem";
import HostRequestListItem from "features/messages/requests/HostRequestListItem";
import useMessageListsAutoRefetch from "features/messages/useMessageListsAutoRefetch";
import OnboardingNoteSlot from "features/onboardingNotes/OnboardingNoteSlot";
import { messageThreadsListKey } from "features/queryKeys";
import { RpcError } from "grpc-web";
import { useTranslation } from "i18n";
import { MESSAGES } from "i18n/namespaces";
import Link from "next/link";
import { useRouter } from "next/router";
import { ListMessageThreadsRes, MessageThread } from "proto/conversations_pb";
import React, { useState } from "react";
import { MessageFilterType, messageTypeStrings, routeToGroupChat, routeToHostRequest } from "routes";
import { service } from "service";
import { theme } from "theme";
import useOnVisibleEffect from "utils/useOnVisibleEffect";

import useNotifications from "../useNotifications";

const PAGE_SIZE = 25;

const StyledWrapper = styled("div")(() => ({
  padding: theme.spacing(0, 2),
}));

const StyledList = styled(List)(({ theme }) => ({
  padding: 0,
  marginInline: theme.spacing(-1),
  "& > a": { display: "block", color: "inherit", textDecoration: "none", borderRadius: 16 },
  "& > a[aria-current=page]": { backgroundColor: "var(--mui-palette-action-selected)" },
  "& .MuiListItemButton-root": { paddingInline: theme.spacing(1.25), paddingBlock: theme.spacing(1.5) },
}));

const StyledFilterContainer = styled("div")(({ theme }) => ({
  display: "flex",
  gap: 4,
  alignItems: "center",
  padding: "6px 18px 12px",
  margin: theme.spacing(0, -2, 1),
  borderBottom: "1px solid var(--mui-palette-divider)",
  "& .MuiChip-root": {
    border: 0,
    backgroundColor: "transparent",
    color: "var(--mui-palette-text-secondary)",
    fontWeight: 400,
  },
  "& .MuiChip-root:hover": { backgroundColor: "var(--mui-palette-action-hover)" },
  "& .MuiChip-colorPrimary": {
    color: "var(--mui-palette-primary-main)",
    backgroundColor: "var(--mui-palette-action-selected)",
    fontWeight: 500,
  },
  "& .MuiChip-root:last-of-type": { minWidth: 0 },
}));

const StyledNoteContainer = styled("div")(() => ({
  marginBottom: theme.spacing(2),
  "&:empty": { display: "none" },
}));

// clicking the overflow menu / its items shouldn't navigate into the thread
function guardMenuNavigation(e: React.MouseEvent) {
  const target = e.target as HTMLElement;
  if (target.closest("button") || target.closest('[role="menu"]')) {
    e.preventDefault();
  }
}

export default function AllMessagesTab() {
  const { t } = useTranslation(MESSAGES);
  const router = useRouter();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const { data: notifications } = useNotifications();
  const isPublicTripsEnabled = useFeatureValue("public_trips_enabled", false);

  useMessageListsAutoRefetch();

  // Get filter from URL path, default to "all"
  const slugs =
    typeof router.query.slug === "undefined"
      ? ["all"]
      : typeof router.query.slug === "string"
        ? [router.query.slug]
        : router.query.slug;

  const filterFromPath = slugs[0] as MessageFilterType;
  const filter: MessageFilterType =
    !slugs[1] &&
    messageTypeStrings.includes(filterFromPath) &&
    (filterFromPath !== "public-trips" || isPublicTripsEnabled)
      ? filterFromPath
      : "all";

  const showArchived = filter === "archived";
  const { categories, onlyUnread, onlyArchived } = messageFilterToRequest(filter);

  const handleFilterChange = (newFilter: MessageFilterType) => {
    setMenuAnchor(null);
    router.push(`/messages/${newFilter}`);
  };

  const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery<
    ListMessageThreadsRes.AsObject,
    RpcError
  >({
    queryKey: messageThreadsListKey(filter),
    queryFn: ({ pageParam }) =>
      service.conversations.listMessageThreads({
        categories,
        onlyUnread,
        onlyArchived,
        pageToken: pageParam as string | undefined,
        pageSize: PAGE_SIZE,
      }),
    getNextPageParam: (lastPage) => (lastPage.nextPageToken ? lastPage.nextPageToken : undefined),
    initialPageParam: undefined,
  });

  const threads = data?.pages.flatMap((page) => page.threadsList) ?? [];

  const { ref: loadMoreRef } = useOnVisibleEffect(hasNextPage && !isFetchingNextPage ? fetchNextPage : undefined);

  // Unread badge counts (role-based, from the ping). hosting + surfing already
  // include public-trip offers, so "all" is chats + hosting + surfing.
  const unseenChatsCount = notifications?.unseenMessageCount ?? 0;
  const unseenHostingCount = notifications?.unseenHostingHostRequestCount ?? 0;
  const unseenSurfingCount = notifications?.unseenSurfingHostRequestCount ?? 0;
  const unseenPublicTripsCount = notifications?.unseenPublicTripOfferCount ?? 0;
  const unseenAllCount = unseenChatsCount + unseenHostingCount + unseenSurfingCount;

  const moreFilters: { filter: MessageFilterType; label: string; count: number }[] = [
    { filter: "chats", label: t("messages_page.tabs.chats"), count: unseenChatsCount },
    { filter: "hosting", label: t("messages_page.tabs.hosting"), count: unseenHostingCount },
    { filter: "surfing", label: t("messages_page.tabs.surfing"), count: unseenSurfingCount },
    { filter: "public-trips", label: t("messages_page.tabs.public_trips"), count: unseenPublicTripsCount },
    { filter: "archived", label: t("archive.archived"), count: 0 },
  ];
  const selectedFilter = moreFilters.find((option) => option.filter === filter);

  const renderThread = (thread: MessageThread.AsObject) => {
    if (thread.groupChat) {
      return (
        <Link
          aria-current={slugs[0] === "chats" && Number(slugs[1]) === thread.groupChat.groupChatId ? "page" : undefined}
          key={`chat-${thread.groupChat.groupChatId}`}
          href={routeToGroupChat(thread.groupChat.groupChatId)}
          onClick={guardMenuNavigation}
        >
          <GroupChatListItem groupChat={thread.groupChat} isArchived={showArchived} />
        </Link>
      );
    }
    if (thread.hostRequest) {
      return (
        <Link
          aria-current={
            slugs[0] === "request" && Number(slugs[1]) === thread.hostRequest.hostRequestId ? "page" : undefined
          }
          key={`request-${thread.hostRequest.hostRequestId}`}
          href={routeToHostRequest(thread.hostRequest.hostRequestId)}
          onClick={guardMenuNavigation}
        >
          <HostRequestListItem hostRequest={thread.hostRequest} isArchived={showArchived} />
        </Link>
      );
    }
    return null;
  };

  const emptyStateText = showArchived ? t("archive.no_archived_messages") : t("all_messages_tab.no_messages");

  let messagesContent;
  if (error) {
    messagesContent = <Alert severity="error">{error.message}</Alert>;
  } else if (isLoading) {
    messagesContent = <CenteredSpinner />;
  } else {
    messagesContent = (
      <StyledList>
        {threads.length === 0 ? (
          <li
            style={{
              padding: "32px 16px",
              textAlign: "center",
              color: "var(--mui-palette-text-secondary)",
              fontSize: "0.875rem",
            }}
          >
            {emptyStateText}
          </li>
        ) : (
          threads.map(renderThread)
        )}
        {hasNextPage && (
          <div ref={loadMoreRef}>
            <CenteredSpinner />
          </div>
        )}
      </StyledList>
    );
  }

  return (
    <StyledWrapper>
      <PullToRefresh queryKeys={[messageThreadsListKey(filter)]} />

      <StyledFilterContainer>
        <Chip
          aria-pressed={filter === "all"}
          label={t("all_messages_tab.filter.all")}
          onClick={() => handleFilterChange("all")}
          color={filter === "all" ? "primary" : "default"}
          variant={filter === "all" ? "filled" : "outlined"}
        />
        <NotificationBadge count={unseenAllCount}>
          <Chip
            aria-pressed={filter === "unread"}
            label={t("messages_page.tabs.unread")}
            onClick={() => handleFilterChange("unread")}
            color={filter === "unread" ? "primary" : "default"}
            variant={filter === "unread" ? "filled" : "outlined"}
          />
        </NotificationBadge>
        <Chip
          sx={{ marginInlineStart: "auto", maxWidth: "52%" }}
          label={
            <span style={{ display: "flex", alignItems: "center" }}>
              {selectedFilter?.label ?? t("messages_page.more_filters")}
              <ExpandMoreRounded fontSize="small" />
            </span>
          }
          aria-haspopup="menu"
          aria-expanded={!!menuAnchor}
          onClick={(event) => setMenuAnchor(event.currentTarget)}
          color={selectedFilter ? "primary" : "default"}
          variant={selectedFilter ? "filled" : "outlined"}
        />
        <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
          {moreFilters
            .filter((option) => option.filter !== "public-trips" || isPublicTripsEnabled)
            .map((option) => (
              <MenuItem
                key={option.filter}
                selected={option.filter === filter}
                onClick={() => handleFilterChange(option.filter === "archived" && showArchived ? "all" : option.filter)}
              >
                <NotificationBadge count={option.count}>{option.label}</NotificationBadge>
              </MenuItem>
            ))}
        </Menu>
      </StyledFilterContainer>
      <StyledNoteContainer>
        <OnboardingNoteSlot placement="messages.list" />
      </StyledNoteContainer>
      {messagesContent}
    </StyledWrapper>
  );
}
