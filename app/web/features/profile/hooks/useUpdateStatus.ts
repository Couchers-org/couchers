import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuthContext } from "features/auth/AuthProvider";
import { userKey } from "features/queryKeys";
import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import { RpcError } from "grpc-web";
import { HostingStatus, MeetupStatus, User } from "proto/api_pb";
import { service } from "service";

type StatusChange = { hostingStatus?: HostingStatus; meetupStatus?: MeetupStatus };

/** Saves your hosting or meetup status on its own, showing it straight away and putting it back if the save fails. */
export default function useUpdateStatus() {
  const queryClient = useQueryClient();
  const userId = useAuthContext().authState.userId ?? 0;

  return useMutation<Empty, RpcError, StatusChange, { previous?: User.AsObject }>({
    mutationFn: (change) => service.user.updateHostingAndMeetupStatus(change),
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: userKey(userId) });
      const previous = queryClient.getQueryData<User.AsObject>(userKey(userId));
      if (previous) {
        queryClient.setQueryData<User.AsObject>(userKey(userId), { ...previous, ...change });
      }
      return { previous };
    },
    onError: (_error, _change, onMutateResult) => {
      if (onMutateResult?.previous) queryClient.setQueryData(userKey(userId), onMutateResult.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: userKey(userId) }),
  });
}
