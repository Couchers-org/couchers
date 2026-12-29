import { styled } from "@mui/material";
import TextBody from "components/TextBody";
import ControlMessageView from "features/messages/messagelist/ControlMessageView";
import { isControlMessage } from "features/messages/utils";
import { useTranslation } from "i18n";
import { MESSAGES } from "i18n/namespaces";
import { Message } from "proto/messages_pb";
import * as React from "react";
import { theme } from "theme";

import MessageView from "./MessageView";

const List = styled("div")(() => ({
  display: "flex",
  flexDirection: "column-reverse",
  paddingBlock: theme.spacing(2),
  width: "100%",
  maxWidth: 880,
  marginInline: "auto",
}));

const MessageWrapper = styled(MessageView)(() => ({
  marginBottom: theme.spacing(1),
  "&:nth-of-type(1)": {
    marginBottom: 0,
  },
}));

const ControlMessageWrapper = styled(ControlMessageView)(() => ({
  marginBottom: theme.spacing(1),
  "&:nth-of-type(1)": {
    marginBottom: 0,
  },
}));

interface MessageListProps {
  messages: Array<Message.AsObject>;
  markLastSeen(messageId: number): void;
  className?: string;
  isDm?: boolean;
  isOffer?: boolean;
  // shown on the earliest non-control message
  firstMessageCaption?: React.ReactNode;
}

export default function MessageList({
  markLastSeen,
  messages,
  className,
  isDm = false,
  isOffer = false,
  firstMessageCaption,
}: MessageListProps) {
  const { t } = useTranslation(MESSAGES);
  // newest first
  const firstMessageId = firstMessageCaption
    ? messages.findLast((message) => !isControlMessage(message))?.messageId
    : undefined;

  return (
    <List className={className} data-testid="message-list">
      {messages.length ? (
        messages.map((message) =>
          isControlMessage(message) ? (
            <ControlMessageWrapper
              key={message.messageId}
              onVisible={() => markLastSeen(message.messageId)}
              message={message}
              isOffer={isOffer}
            />
          ) : (
            <MessageWrapper
              key={message.messageId}
              onVisible={() => markLastSeen(message.messageId)}
              message={message}
              isDm={isDm}
              caption={message.messageId === firstMessageId ? firstMessageCaption : undefined}
            />
          ),
        )
      ) : (
        <TextBody>{t("chat_view.no_messages_state_text")}</TextBody>
      )}
    </List>
  );
}
