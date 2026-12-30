import { useFeatureValue } from "@growthbook/growthbook-react";
import { useAuthContext } from "features/auth/AuthProvider";
import { usePersistedState } from "platform/usePersistedState";
import { useEffect, useState } from "react";
import { useIsClient } from "utils/hooks";

import CelebrationBanner from "./CelebrationBanner";
import CelebrationOverlay from "./CelebrationOverlay";
import { CELEBRATION_100K_FLAG, CELEBRATION_100K_SEEN_KEY } from "./constants";
import { useMemberClusters } from "./useMemberClusters";

interface Celebration100kProps {
  /** Play the overlay by itself the first time this device opens the page */
  autoPlay?: boolean;
}

/**
 * The 100k members celebration for logged-in members, switched on and off with a feature flag for the week.
 * Shows a one-row banner with a replay, and (when `autoPlay` is set) plays the overlay once per device.
 */
export default function Celebration100k({ autoPlay = false }: Celebration100kProps) {
  const isFlagOn = useFeatureValue(CELEBRATION_100K_FLAG, false);
  const { authState } = useAuthContext();
  const isEnabled = isFlagOn && authState.authenticated;
  // Storage is only readable in the browser, so render nothing until then to avoid a hydration mismatch
  const isClient = useIsClient();
  const [hasSeen, setHasSeen] = usePersistedState(CELEBRATION_100K_SEEN_KEY, false);
  const [isOpen, setIsOpen] = useState(false);

  // Load the map data before opening, so slow connections don't sit on an empty map
  const willAutoPlay = isEnabled && isClient && autoPlay && !hasSeen;
  const { isSuccess: membersLoaded } = useMemberClusters(willAutoPlay);

  const shouldStart = willAutoPlay && membersLoaded;
  if (shouldStart && !isOpen) setIsOpen(true);

  useEffect(() => {
    // If the data doesn't load (slow or dropped connection), it autoplays on a later visit instead
    if (!shouldStart) return;
    // Marked as seen as soon as it starts, so closing early or reloading doesn't play it again
    setHasSeen(true);
  }, [shouldStart, setHasSeen]);

  if (!isEnabled || !isClient) return null;

  return (
    <>
      {(hasSeen || !autoPlay) && <CelebrationBanner onReplay={() => setIsOpen(true)} />}
      <CelebrationOverlay open={isOpen} onClose={() => setIsOpen(false)} />
    </>
  );
}
