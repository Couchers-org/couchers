import Button from "components/Button";
import { PersonAddIcon } from "components/Icons";
import { PROFILE } from "i18n/namespaces";
import Link from "next/link";
import { useTranslation } from "next-i18next";
import { FriendRequest } from "proto/api_pb";
import React from "react";
import { connectionsRoute } from "routes";

import { subtleActionProps } from "./subtleAction";

interface PendingFriendReqButtonProps {
  friendRequest: FriendRequest.AsObject;
  subtle?: boolean;
}

function PendingFriendReqButton({ friendRequest, subtle = false }: PendingFriendReqButtonProps) {
  const { t } = useTranslation([PROFILE]);

  return (
    <Button
      component={Link}
      startIcon={<PersonAddIcon />}
      href={`${connectionsRoute}?from=${friendRequest.userId}`}
      {...(subtle && subtleActionProps)}
    >
      {t("profile:connection_pending")}
    </Button>
  );
}

export default PendingFriendReqButton;
