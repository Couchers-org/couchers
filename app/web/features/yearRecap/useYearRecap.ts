import { useFeatureValue } from "@growthbook/growthbook-react";
import { useQuery } from "@tanstack/react-query";
import { useAuthContext } from "features/auth/AuthProvider";
import { yearRecapQueryKey } from "features/queryKeys";
import { RpcError, StatusCode } from "grpc-web";
import { YearRecap } from "proto/account_pb";
import { service } from "service";
import shouldRetryQuery from "utils/shouldRetryQuery";

import { YEAR_RECAP_FLAG } from "./constants";

/** Whether the year recap is on for this member: the flag is on and they're logged in */
export function useIsYearRecapEnabled() {
  const isFlagOn = useFeatureValue(YEAR_RECAP_FLAG, false);
  const { authState } = useAuthContext();
  return isFlagOn && authState.authenticated;
}

export function useYearRecap() {
  const isEnabled = useIsYearRecapEnabled();
  return useQuery<YearRecap.AsObject, RpcError>({
    queryKey: [yearRecapQueryKey],
    queryFn: () => service.account.getYearRecap(),
    enabled: isEnabled,
    // each recap is saved ahead of time, so it doesn't change while the page is open
    staleTime: Infinity,
    // NOT_FOUND means the member has no recap
    retry: (failureCount, error) => error.code !== StatusCode.NOT_FOUND && shouldRetryQuery(failureCount, error),
  });
}

/** Whether to show the recap anywhere: it's on, and the member has one */
export function useHasYearRecap() {
  const { data } = useYearRecap();
  return !!data;
}
