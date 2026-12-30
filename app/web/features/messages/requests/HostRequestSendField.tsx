import { UseMutationResult } from "@tanstack/react-query";
import TextField from "components/TextField";
import { useAuthContext } from "features/auth/AuthProvider";
import { Composer, SendButton } from "features/messages/Composer";
import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import { RpcError } from "grpc-web";
import { useTranslation } from "i18n";
import { GLOBAL, MESSAGES } from "i18n/namespaces";
import { HostRequest } from "proto/requests_pb";
import React from "react";
import { useForm } from "react-hook-form";
import { isHostRequestPast } from "utils/hostRequests";

import HostRequestGuideLinks from "./HostRequestGuideLinks";

interface MessageFormData {
  text: string;
}

interface HostRequestSendFieldProps {
  hostRequest: HostRequest.AsObject;
  sendMutation: UseMutationResult<string | undefined | Empty, RpcError, string>;
}

export default function HostRequestSendField({ hostRequest, sendMutation }: HostRequestSendFieldProps) {
  const { t } = useTranslation([MESSAGES, GLOBAL]);
  const { authState } = useAuthContext();

  const isHost = hostRequest.hostUserId === authState.userId;

  const { mutate: handleSend, isPending } = sendMutation;

  const { register, handleSubmit, reset, watch } = useForm<MessageFormData>();
  const messageText = watch("text", "");
  const onSubmit = handleSubmit(async (data: MessageFormData) => {
    handleSend(data.text);
    reset();
  });

  const isPast = isHostRequestPast(hostRequest);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter" && event.ctrlKey) {
      event.preventDefault();
      onSubmit();
    }
  };

  return (
    <form onSubmit={onSubmit}>
      <HostRequestGuideLinks
        isPast={isPast}
        isHost={isHost}
        isOffer={!!hostRequest.publicTripId}
        status={hostRequest.status}
      />
      <Composer>
        <TextField
          {...register("text")}
          fullWidth
          placeholder={t("messages:chat_input.placeholder")}
          slotProps={{ htmlInput: { "aria-label": t("messages:chat_input.label") } }}
          id="host-request-message"
          multiline
          onKeyDown={handleKeyDown}
          maxRows={6}
          size="small"
        />
        <SendButton loading={isPending} disabled={!messageText.trim() || isPending} />
      </Composer>
    </form>
  );
}
