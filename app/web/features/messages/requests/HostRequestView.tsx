import { ArchiveOutlined, UnarchiveOutlined } from "@mui/icons-material";
import { Skeleton, styled, useMediaQuery } from "@mui/material";
import { InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Alert from "components/Alert";
import HeaderButton from "components/HeaderButton";
import { BackIcon, OverflowMenuIcon } from "components/Icons";
import Menu, { MenuItem } from "components/Menu";
import { BOTTOM_NAV_BASE_HEIGHT } from "components/Navigation/constants";
import PageTitle from "components/PageTitle";
import PullToRefresh from "components/PullToRefresh";
import { useAuthContext } from "features/auth/AuthProvider";
import { GROUP_CHAT_REFETCH_INTERVAL } from "features/messages/groupchats/constants";
import HostRequestSendField from "features/messages/requests/HostRequestSendField";
import useMarkLastSeen from "features/messages/useMarkLastSeen";
import { useGetPublicTrip } from "features/publicTrips/useListPublicTrips";
import {
  hostRequestKey,
  hostRequestMessagesKey,
  hostRequestsListKey,
  listNotificationsQueryKey,
  messageThreadsListKey,
  pingQueryKey,
} from "features/queryKeys";
import { useLiteUser } from "features/userQueries/useLiteUsers";
import { RpcError, StatusCode } from "grpc-web";
import { useTranslation } from "i18n";
import { localizeDateRange } from "i18n/datetimes";
import { MESSAGES } from "i18n/namespaces";
import { useRouter } from "next/router";
import { HostRequestStatus } from "proto/messages_pb";
import { GetHostRequestMessagesRes, RespondHostRequestReq } from "proto/requests_pb";
import { useEffect, useRef, useState } from "react";
import { messagesRoute } from "routes";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import { theme } from "theme";
import { isLocalDateRangePast, localDateRangeFromProto } from "utils/date";
import { firstName } from "utils/names";
import { sendNativeBack, useIsNativeEmbed } from "utils/nativeLink";

import { requestStatusToTransKey } from "../constants";
import ChatContent from "../groupchats/ChatContent";
import HostRequestFeedbackCard from "./HostRequestFeedbackCard";
import HostRequestReferenceCard from "./HostRequestReferenceCard";
import HostRequestRespondButtons from "./HostRequestRespondButtons";
import HostRequestStatusBanner from "./HostRequestStatusBanner";
import HostRequestUserSummarySection from "./HostRequestUserSummarySection";
import PublicTripOriginalMessage, { PublicTripUnavailable } from "./PublicTripOriginalMessage";

const StyledHeader = styled("div")(({ theme }) => ({
  padding: theme.spacing(1, 2),
  borderBottom: `1px solid ${theme.palette.divider}`,
  alignItems: "center",
  display: "flex",
  flexShrink: 0,
  "& > * + *": {
    marginInlineStart: theme.spacing(2),
  },

  [theme.breakpoints.down("sm")]: {
    padding: theme.spacing(0, 1.5),
  },
}));

const StyledPageTitle = styled(PageTitle)({
  flexGrow: 1,
  width: "100%",
  display: "flex",
  alignItems: "center",
  marginInlineEnd: theme.spacing(2),
  marginInlineStart: theme.spacing(2),
  "& > *": { marginInlineEnd: theme.spacing(2) },

  [theme.breakpoints.down("sm")]: {
    fontSize: "0.9rem",
  },
});

const StyledPageWrapper = styled("div")<{ isNativeEmbed: boolean }>(({ theme, isNativeEmbed }) => ({
  display: "flex",
  flexDirection: "column",
  // Use dvh (dynamic viewport height) which adjusts for mobile keyboard
  // Use CSS custom property set by Navigation component for actual height
  height: isNativeEmbed
    ? "calc(100dvh - var(--nav-height, 3.5rem) - var(--cookie-banner-height, 0px))"
    : `calc(100dvh - var(--nav-height, 3.5rem) - ${BOTTOM_NAV_BASE_HEIGHT}px - env(safe-area-inset-bottom, 0px) - var(--cookie-banner-height, 0px))`,

  [theme.breakpoints.up("md")]: {
    // On desktop, only subtract top nav (no bottom nav)
    height: "calc(100dvh - var(--nav-height, 4rem) - var(--cookie-banner-height, 0px))",
  },
}));

// Footer is fixed at bottom - never scrolls away
const StyledFooter = styled("div")(({ theme }) => ({
  background: "var(--mui-palette-background-default)",
  flexShrink: 0,
  paddingBottom: theme.spacing(2),
  paddingLeft: theme.spacing(2),
  paddingRight: theme.spacing(2),

  [theme.breakpoints.down("md")]: {
    paddingLeft: theme.spacing(1),
    paddingRight: theme.spacing(1),
    paddingBottom: `calc(${theme.spacing(2)} + env(safe-area-inset-bottom, 0px))`,
  },
}));

export default function HostRequestView({ hostRequestId }: { hostRequestId: number }) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([MESSAGES]);
  const isNativeEmbed = useIsNativeEmbed();

  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const { data: hostRequest, error: hostRequestError } = useQuery({
    queryKey: hostRequestKey(hostRequestId),
    queryFn: () => service.requests.getHostRequest(hostRequestId),
    enabled: !!hostRequestId,
  });

  const {
    data: messagesRes,
    isLoading: isMessagesLoading,
    error: messagesError,
    fetchNextPage,
    isFetchingNextPage,
    hasNextPage,
  } = useInfiniteQuery<
    GetHostRequestMessagesRes.AsObject,
    RpcError,
    InfiniteData<GetHostRequestMessagesRes.AsObject>,
    (string | number | undefined)[],
    number
  >({
    queryKey: hostRequestMessagesKey(hostRequestId),
    queryFn: ({ pageParam: lastMessageId }) => service.requests.getHostRequestMessages(hostRequestId, lastMessageId),
    enabled: !!hostRequestId,
    initialPageParam: 0,
    getNextPageParam: (lastPage) => (lastPage.noMore ? undefined : lastPage.lastMessageId),
    refetchInterval: GROUP_CHAT_REFETCH_INTERVAL,
  });

  const { data: surfer } = useLiteUser(hostRequest?.surferUserId);
  const { data: host } = useLiteUser(hostRequest?.hostUserId);
  const currentUserId = useAuthContext().authState.userId;
  const isOffer = !!hostRequest?.publicTripId;
  const { data: publicTrip, error: publicTripError } = useGetPublicTrip(hostRequest?.publicTripId ?? 0);
  // Whether the viewer is the host of the *stay* (the one offering a couch).
  // surferUserId/hostUserId are generated stay-role columns, so the backend has already reversed
  // them for public-trip offers: hostUserId is the host either way. Reversing again here would
  // invert the role on offers.
  const isHost = hostRequest?.hostUserId === currentUserId;
  // The other party in the conversation, independent of stay-role.
  const otherUser = hostRequest?.surferUserId === currentUserId ? host : surfer;
  const isRequestPast = hostRequest && isLocalDateRangePast(localDateRangeFromProto(hostRequest));

  const titleStatus =
    hostRequest && t(requestStatusToTransKey[hostRequest.status as keyof typeof requestStatusToTransKey]);
  const titleTransKey = isOffer
    ? isHost
      ? "host_request_view.invitation_title_for_host"
      : "host_request_view.invitation_title_for_surfer"
    : isHost
      ? "host_request_view.title_for_host"
      : "host_request_view.title_for_surfer";
  let title =
    otherUser && hostRequest
      ? t(titleTransKey, {
          user: firstName(otherUser.name),
          status: titleStatus,
        })
      : undefined;

  if (isRequestPast) {
    title = title + ` (${t("host_request_status.past")})`;
  }

  const queryClient = useQueryClient();
  const sendMutation = useMutation<string | undefined, RpcError, string>({
    mutationFn: (text: string) => service.requests.sendHostRequestMessage(hostRequestId, text),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: hostRequestMessagesKey(hostRequestId),
      });
      queryClient.invalidateQueries({ queryKey: hostRequestsListKey() });
      queryClient.invalidateQueries({ queryKey: messageThreadsListKey() });
    },
  });
  const respondMutation = useMutation<void, RpcError, Required<RespondHostRequestReq.AsObject>>({
    mutationFn: (req) => service.requests.respondHostRequest(req.hostRequestId, req.status, req.text),

    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: hostRequestKey(hostRequest?.hostRequestId),
      });
      queryClient.invalidateQueries({
        queryKey: hostRequestMessagesKey(hostRequestId),
      });
      queryClient.invalidateQueries({ queryKey: hostRequestsListKey() });
      queryClient.invalidateQueries({ queryKey: messageThreadsListKey() });
    },
  });

  const { mutate: markLastRequestSeen } = useMutation({
    mutationFn: (messageId: number) => service.requests.markLastRequestSeen(hostRequestId, messageId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: hostRequestKey(hostRequestId),
      });
      queryClient.invalidateQueries({ queryKey: messageThreadsListKey() });
      queryClient.invalidateQueries({ queryKey: [pingQueryKey] });
      // The backend also marks the related notifications seen, so refresh the feed.
      queryClient.invalidateQueries({ queryKey: [listNotificationsQueryKey] });
    },
  });
  const { markLastSeen } = useMarkLastSeen(markLastRequestSeen, hostRequest?.lastSeenMessageId);

  // Mark the thread seen as soon as it's opened (while still mounted), so the
  // read state and unread badges update reliably even if the user navigates back
  // immediately — the per-message onVisible debounce alone can be lost on unmount.
  const latestMessageId = messagesRes?.pages?.[0]?.messagesList?.[0]?.messageId;
  useEffect(() => {
    if (hostRequest && latestMessageId && latestMessageId > hostRequest.lastSeenMessageId) {
      markLastRequestSeen(latestMessageId);
    }
  }, [hostRequest, latestMessageId, markLastRequestSeen]);

  const archiveMutation = useMutation<void, RpcError>({
    mutationFn: async () => {
      await service.requests.setHostRequestArchiveStatus(hostRequestId, !hostRequest?.isArchived);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: hostRequestsListKey() });
      queryClient.invalidateQueries({ queryKey: messageThreadsListKey() });
      queryClient.invalidateQueries({
        queryKey: hostRequestKey(hostRequestId),
      });
      router.push(messagesRoute);
    },
  });

  const handleBannerRespond = (status: HostRequestStatus) => () => {
    respondMutation.mutate({ hostRequestId, status, text: "" });
  };

  const router = useRouter();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuAnchor = useRef<HTMLButtonElement>(null);

  // Go back to wherever the user came from (preserving the messages tab they were
  // on). On the native embed, pop the native nav stack; on web go back if there's
  // in-app history, otherwise fall back to the messages list.
  const handleBack = () => {
    if (isNativeEmbed) {
      sendNativeBack();
      return;
    }
    if (window.history.length > 1) {
      router.back();
    } else {
      router.push(messagesRoute);
    }
  };

  const hasError = respondMutation.error || sendMutation.error || hostRequestError;

  if (!hostRequestId) {
    return <Alert severity="error">{t("host_request_view.error_message")}</Alert>;
  }

  return (
    <StyledPageWrapper isNativeEmbed={isNativeEmbed}>
      <PullToRefresh queryKeys={[hostRequestKey(hostRequestId), hostRequestMessagesKey(hostRequestId)]} />
      <StyledHeader>
        <HeaderButton
          onClick={handleBack}
          aria-label={t("host_request_view.back_button_a11y_label")}
          {...(isMobile ? { size: "small" } : {})}
        >
          <BackIcon sx={{ fontSize: isMobile ? "small" : "medium" }} />
        </HeaderButton>

        <StyledPageTitle>{!title || hostRequestError ? <Skeleton width="100" /> : title}</StyledPageTitle>

        <HeaderButton
          onClick={() => setIsMenuOpen(true)}
          aria-label={t("show_more_actions_button_a11y")}
          aria-haspopup="true"
          aria-controls="request-menu"
          ref={menuAnchor}
          {...(isMobile ? { size: "small" } : {})}
        >
          <OverflowMenuIcon sx={{ fontSize: isMobile ? "small" : "medium" }} />
        </HeaderButton>
        <Menu
          id="request-menu"
          anchorEl={menuAnchor.current}
          keepMounted
          open={isMenuOpen}
          onClose={() => setIsMenuOpen(false)}
        >
          {hostRequest && (
            <MenuItem
              onClick={() => {
                archiveMutation.mutate();
                setIsMenuOpen(false);
              }}
              disabled={archiveMutation.isPending}
            >
              {hostRequest.isArchived ? (
                <>
                  <UnarchiveOutlined fontSize="small" sx={{ mr: 1 }} />
                  {t("archive.unarchive_button")}
                </>
              ) : (
                <>
                  <ArchiveOutlined fontSize="small" sx={{ mr: 1 }} />
                  {t("archive.archive_button")}
                </>
              )}
            </MenuItem>
          )}
        </Menu>
      </StyledHeader>
      <HostRequestUserSummarySection
        hostRequest={hostRequest}
        otherUser={otherUser}
        isOffer={isOffer}
        publicTrip={publicTrip}
      />
      {hostRequest && !isRequestPast && (
        <HostRequestStatusBanner
          isHost={isHost}
          status={hostRequest.status}
          isOffer={isOffer}
          isLoading={respondMutation.isPending}
          onAccept={handleBannerRespond(HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED)}
          onDecline={handleBannerRespond(HostRequestStatus.HOST_REQUEST_STATUS_REJECTED)}
          onCancel={handleBannerRespond(HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED)}
          hostName={otherUser ? firstName(otherUser.name) : undefined}
        />
      )}
      {hasError && (
        <Alert severity={"error"}>
          {respondMutation.error?.message || sendMutation.error?.message || hostRequestError?.message || ""}
        </Alert>
      )}
      {messagesError && <Alert severity="error">{messagesError.message}</Alert>}
      <ChatContent
        isHostRequest
        isLoading={isMessagesLoading}
        messages={messagesRes}
        hostRequest={hostRequest}
        header={
          publicTrip ? (
            <PublicTripOriginalMessage trip={publicTrip} />
          ) : publicTripError?.code === StatusCode.NOT_FOUND ? (
            <PublicTripUnavailable />
          ) : undefined
        }
        firstMessageCaption={
          isOffer && hostRequest
            ? t("host_request_view.public_trip_offer_message_with_dates", {
                date_range: localizeDateRange(
                  Temporal.PlainDateTime.from(hostRequest.fromDate),
                  Temporal.PlainDateTime.from(hostRequest.toDate),
                  locale,
                  { abbreviate: true },
                ),
              })
            : undefined
        }
        fetchNextPage={fetchNextPage}
        isFetchingNextPage={isFetchingNextPage}
        hasNextPage={!!hasNextPage}
        markLastSeen={markLastSeen}
        isError={!!messagesError}
        footer={
          hostRequest ? (
            <>
              {!isRequestPast && (
                <HostRequestRespondButtons
                  isHost={isHost}
                  status={hostRequest.status}
                  isOffer={isOffer}
                  isLoading={respondMutation.isPending}
                  handleStatus={handleBannerRespond}
                  name={otherUser ? firstName(otherUser.name) : undefined}
                />
              )}
              {isHost && hostRequest.needHostRequestFeedback && (
                <HostRequestFeedbackCard hostRequestId={hostRequestId} />
              )}
              <HostRequestReferenceCard hostRequest={hostRequest} />
            </>
          ) : undefined
        }
      />
      <StyledFooter>
        {hostRequest && <HostRequestSendField hostRequest={hostRequest} sendMutation={sendMutation} />}
      </StyledFooter>
    </StyledPageWrapper>
  );
}
