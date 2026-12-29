import { usePersistedState } from "platform/usePersistedState";
import { useCallback, useEffect } from "react";

import { ONBOARDING_NOTES, OnboardingNoteId } from "./notes";

const STORAGE_KEY = "onboardingNotes.dismissed";

type Dismissed = Partial<Record<string, string>>;

export default function useDismissedNotes() {
  const [dismissed, setDismissed] = usePersistedState<Dismissed>(STORAGE_KEY, {});

  // drop dismissals of notes that no longer exist, so retired notes leave nothing behind
  useEffect(() => {
    const kept = Object.fromEntries(Object.entries(dismissed).filter(([id]) => id in ONBOARDING_NOTES));
    if (Object.keys(kept).length !== Object.keys(dismissed).length) {
      setDismissed(kept);
    }
  }, [dismissed, setDismissed]);

  const isDismissed = useCallback((id: OnboardingNoteId) => dismissed[id] !== undefined, [dismissed]);

  const dismiss = useCallback(
    (id: OnboardingNoteId) => setDismissed({ ...dismissed, [id]: new Date().toISOString() }),
    [dismissed, setDismissed],
  );

  return { isDismissed, dismiss };
}
