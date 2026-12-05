import { SetMutationError } from "features/connections/friends";
import AddFriendButton from "features/connections/friends/AddFriendButton";
import { User } from "proto/api_pb";

import PendingFriendReqButton from "./PendingFriendReqButton";

interface FriendActionsProps {
  user: User.AsObject;
  setMutationError: SetMutationError;
  subtle?: boolean;
}

export default function FriendActions({ user, setMutationError, subtle = false }: FriendActionsProps) {
  if (user.friends === User.FriendshipStatus.NOT_FRIENDS) {
    return <AddFriendButton userId={user.userId} setMutationError={setMutationError} subtle={subtle} />;
  } else if (user.pendingFriendRequest && user.pendingFriendRequest.sent === false) {
    return <PendingFriendReqButton friendRequest={user.pendingFriendRequest} subtle={subtle} />;
  } else {
    return null;
  }
}
