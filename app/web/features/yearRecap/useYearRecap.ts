import { useFeatureValue } from "@growthbook/growthbook-react";
import { useQuery } from "@tanstack/react-query";
import { useAuthContext } from "features/auth/AuthProvider";
import { yearRecapQueryKey } from "features/queryKeys";
import { service } from "service";

import { YEAR_RECAP_FLAG } from "./constants";

/** Whether the year recap is on for this member: the flag is on and they're logged in */
export function useIsYearRecapEnabled() {
  const isFlagOn = useFeatureValue(YEAR_RECAP_FLAG, false);
  const { authState } = useAuthContext();
  return isFlagOn && authState.authenticated;
}

export function useYearRecap() {
  const isEnabled = useIsYearRecapEnabled();
  return useQuery({
    queryKey: [yearRecapQueryKey],
    queryFn: () => service.account.getYearRecap(),
    enabled: isEnabled,
    // the backend saves each recap, so it doesn't change while the page is open
    staleTime: Infinity,
  });
}
