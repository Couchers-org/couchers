import { useAuthContext } from "features/auth/AuthProvider";
import { useUser } from "features/userQueries/useUsers";
import { useMemo } from "react";
import type { FocusPoint } from "utils/pelias";

/**
 * The logged-in user's profile location as a soft `focus.point`, used when `useLocationBias` has
 * nothing. Undefined when logged out, loading, or unset. `enabled` is required so surfaces that
 * don't bias make no user request.
 */
export default function useProfileLocationBias(enabled: boolean): FocusPoint | undefined {
  const { authState } = useAuthContext();
  // Not `useCurrentUser`: it redirects to login, and this runs on logged-out surfaces.
  const { data: user } = useUser(enabled ? (authState.userId ?? undefined) : undefined);
  const lat = user?.lat;
  const lng = user?.lng;

  return useMemo(() => {
    if (lat === undefined || lng === undefined || (lat === 0 && lng === 0)) {
      return undefined;
    }
    return { lat, lon: lng };
  }, [lat, lng]);
}
