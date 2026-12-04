import { ArchiveOutlined, UnarchiveOutlined } from "@mui/icons-material";
import { capitalize, Chip, ListItem, ListItemAvatar, ListItemText, Skeleton, styled, Typography } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Avatar from "components/Avatar";
import EllipsisMenu, { EllipsisMenuItem } from "components/EllipsisMenu";
import TextBody from "components/TextBody";
import { useAuthContext } from "features/auth/AuthProvider";
import HostRequestStatusIcon from "features/messages/requests/HostRequestStatusIcon";
import ThreadTitleRow from "features/messages/ThreadTitleRow";
import { controlMessage, hasUnreadMessages, isControlMessage, messageTargetId } from "features/messages/utils";
import { useGetPublicTrip } from "features/publicTrips/useListPublicTrips";
import { messageThreadsListKey } from "features/queryKeys";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { useLiteUser } from "features/userQueries/useLiteUsers";
import { RpcError } from "grpc-web";
import { useTranslation } from "i18n";
import { localizeDateRange } from "i18n/datetimes";
import { MESSAGES } from "i18n/namespaces";
import { HostRequest } from "proto/requests_pb";
import React, { useState } from "react";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import { theme } from "theme";
import { isHostRequestPast } from "utils/hostRequests";
import { firstName } from "utils/names";

import HostRequestStatusText from "./HostRequestStatusText";

const StyledHostStatusContainer = styled("div")({
  alignItems: "center",
  display: "flex",
});

const StyledHostRequestStatusIcon = styled(HostRequestStatusIcon)(({ theme }) => ({
  marginInlineEnd: theme.spacing(1),
}));

const StyledListItemContainer = styled("div")(() => ({
  position: "relative",
  width: "100%",
}));

const StyledMenuContainer = styled("div")(() => ({
  position: "absolute",
  bottom: theme.spacing(1),
  right: theme.spacing(1),
  zIndex: 1,
}));

// only the lines below the title share the row with the menu
const StyledSecondary = styled("div")(({ theme }) => ({
  paddingInlineEnd: theme.spacing(5),
}));

const StyledDateAndBadgeContainer = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
  flexWrap: "nowrap",
  overflow: "hidden",
}));

const RequestTypeChip = styled(Chip, {
  shouldForwardProp: (prop) => prop !== "isHost",
})<{ isHost: boolean }>(({ theme, isHost }) => ({
  height: 20,
  fontSize: "0.75rem",
  fontWeight: 500,
  flexShrink: 0,
  backgroundColor: isHost ? "rgba(0, 163, 152, 0.1)" : "rgba(255, 138, 0, 0.1)",
  color: isHost ? "var(--mui-palette-primary-main)" : "#FF8A00",
  "& .MuiChip-label": {
    padding: theme.spacing(0, 1),
  },
  [theme.breakpoints.down("sm")]: {
    height: 18,
    fontSize: "0.65rem",
    "& .MuiChip-label": {
      padding: theme.spacing(0, 0.5),
    },
  },
}));

interface HostRequestListItemProps {
  hostRequest: HostRequest.AsObject;
  className?: string;
  isArchived?: boolean;
}

export default function HostRequestListItem({ hostRequest, className, isArchived = false }: HostRequestListItemProps) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation(MESSAGES);
  const { authState } = useAuthContext();
  // surferUserId/hostUserId are generated stay-role columns, so the backend has already reversed
  // them for public-trip offers: the viewer is the host if their id is the host id.
  const isHost = hostRequest.hostUserId === authState.userId;
  const isOffer = !!hostRequest.publicTripId;
  // which trip an offer is on; cached with the conversation view's
  const { data: publicTrip } = useGetPublicTrip(isOffer ? (hostRequest.publicTripId ?? 0) : 0);
  const { data: currentUser } = useCurrentUser();
  const { data: otherUser, isLoading: isOtherUserLoading } = useLiteUser(
    isHost ? hostRequest.surferUserId : hostRequest.hostUserId,
  );
  const isUnread = hasUnreadMessages(hostRequest);
  //define the latest message author's name and
  //control message target to use in short message preview
  const authorName =
    hostRequest?.latestMessage?.authorUserId === authState.userId
      ? firstName(currentUser?.name) || ""
      : firstName(otherUser?.name) || "";

  const targetName = hostRequest?.latestMessage
    ? messageTargetId(hostRequest.latestMessage) === authState.userId
      ? firstName(currentUser?.name) || ""
      : firstName(otherUser?.name) || ""
    : "";

  //text is the control message text or message text, truncated
  const latestMessageText = hostRequest.latestMessage
    ? isControlMessage(hostRequest.latestMessage)
      ? controlMessage({
          message: hostRequest.latestMessage,
          user: authorName,
          target_user: targetName,
          t,
          isOffer,
        })
      : //if it's a normal message, show "<User's Name>: <The message>"
        `${capitalize(authorName)}: ${hostRequest.latestMessage.text?.text || ""}`
    : "";

  const isPast = hostRequest && isHostRequestPast(hostRequest);

  const queryClient = useQueryClient();

  const [menuAnchorEl, setMenuAnchorEl] = useState<HTMLButtonElement | null>(null);

  const handleMenuOpen = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    setMenuAnchorEl(event.currentTarget);
  };

  const handleMenuClose = (event?: React.MouseEvent | React.KeyboardEvent) => {
    if (event) {
      event.stopPropagation();
    }
    setMenuAnchorEl(null);
  };

  const archiveMutation = useMutation<void, RpcError>({
    mutationFn: async () => {
      await service.requests.setHostRequestArchiveStatus(hostRequest.hostRequestId, !isArchived);
    },
    onMutate: async () => {
      handleMenuClose();
      // Cancel outgoing refetches so they don't overwrite our optimistic update
      await queryClient.cancelQueries({ queryKey: messageThreadsListKey() });
    },
    onSettled: () => {
      // Refetch after mutation completes (success or error)
      queryClient.invalidateQueries({ queryKey: messageThreadsListKey() });
    },
  });

  const menuItems: EllipsisMenuItem[] = [
    {
      icon: isArchived ? UnarchiveOutlined : ArchiveOutlined,
      label: isArchived ? t("archive.unarchive_button") : t("archive.archive_button"),
      onClick: () => {
        archiveMutation.mutate();
      },
    },
  ];

  return (
    <StyledListItemContainer>
      <ListItem
        className={className}
        sx={{
          color: isPast ? "var(--mui-palette-grey-500)" : "var(--mui-palette-text-primary)",
          width: "auto",
        }}
      >
        <ListItemAvatar>
          <Avatar user={otherUser} isProfileLink={false} />
        </ListItemAvatar>
        <ListItemText
          disableTypography
          primary={
            <ThreadTitleRow latestMessageTime={hostRequest.latestMessage?.time} isUnread={isUnread}>
              <Typography
                variant="h2"
                noWrap
                sx={isPast && isUnread ? { color: "var(--mui-palette-text-primary)" } : undefined}
              >
                {!otherUser ? <Skeleton width={100} /> : otherUser.name}
              </Typography>
            </ThreadTitleRow>
          }
          secondary={
            <StyledSecondary>
              <StyledHostStatusContainer>
                <StyledHostRequestStatusIcon status={hostRequest.status} isOffer={isOffer} />
                {isOtherUserLoading ? (
                  <Skeleton width={200} />
                ) : (
                  <HostRequestStatusText
                    isHost={isHost}
                    requestStatus={hostRequest.status}
                    isPast={isPast}
                    isOffer={isOffer}
                    otherName={firstName(otherUser?.name)}
                    hostName={!isHost ? firstName(otherUser?.name) : undefined}
                  />
                )}
              </StyledHostStatusContainer>
              <StyledDateAndBadgeContainer>
                <Typography
                  component="div"
                  variant="h3"
                  sx={{
                    display: "inline",
                    // the chip shortens first, never the dates
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  {localizeDateRange(
                    Temporal.PlainDateTime.from(hostRequest.fromDate),
                    Temporal.PlainDateTime.from(hostRequest.toDate),
                    locale,
                    {
                      includeYear: "auto",
                    },
                  )}
                </Typography>
                <RequestTypeChip
                  label={
                    isOffer
                      ? publicTrip?.communityName
                        ? t("host_request_item.public_trip_chip_with_place", { place: publicTrip.communityName })
                        : t("host_request_item.public_trip_chip")
                      : isHost
                        ? t("messages_page.tabs.hosting")
                        : t("messages_page.tabs.surfing")
                  }
                  isHost={isOffer || isHost}
                  size="small"
                  // a long community name shortens with an ellipsis rather than pushing the row wider
                  sx={isOffer ? { flexShrink: 1, minWidth: 0 } : undefined}
                  title={publicTrip?.communityName}
                />
              </StyledDateAndBadgeContainer>
              <TextBody
                noWrap
                sx={{
                  fontWeight: isUnread ? "bold" : "normal",
                  ...(isPast && isUnread ? { color: "var(--mui-palette-text-primary)" } : {}),
                }}
              >
                {isOtherUserLoading ? <Skeleton width={100} /> : latestMessageText}
              </TextBody>
            </StyledSecondary>
          }
        />
      </ListItem>
      <StyledMenuContainer>
        <EllipsisMenu
          idName={`host-request-${hostRequest.hostRequestId}`}
          isMenuOpen={!!menuAnchorEl}
          menuAnchorEl={menuAnchorEl}
          onMenuOpen={handleMenuOpen}
          onMenuClose={handleMenuClose}
          items={menuItems}
        />
      </StyledMenuContainer>
    </StyledListItemContainer>
  );
}
