import { useGrowthBook } from "@growthbook/growthbook-react";
import { logEvent } from "features/analytics/eventCollector";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";
import { useEffect } from "react";
import { useIsClient } from "utils/hooks";

import { ONBOARDING_NOTES, OnboardingNoteConfig, OnboardingNoteId, OnboardingNotePlacement } from "./notes";
import OnboardingNote from "./OnboardingNote";
import useDismissedNotes from "./useDismissedNotes";

const NOTE_IDS = Object.keys(ONBOARDING_NOTES) as OnboardingNoteId[];

function isRetired(note: OnboardingNoteConfig, now: Date) {
  return note.retireAfter !== undefined && now > new Date(`${note.retireAfter}T23:59:59Z`);
}

/** Shows the first onboarding note for this placement that's eligible and not dismissed, if any */
export default function OnboardingNoteSlot({ placement, href }: { placement: OnboardingNotePlacement; href?: string }) {
  const { t } = useTranslation(GLOBAL);
  const growthbook = useGrowthBook();
  const { isDismissed, dismiss } = useDismissedNotes();
  // dismissals live in localStorage, so wait for the client to avoid a hydration mismatch
  const isClient = useIsClient();

  const now = new Date();
  const id = NOTE_IDS.find((noteId) => {
    const note: OnboardingNoteConfig = ONBOARDING_NOTES[noteId];
    return (
      note.placements.includes(placement) &&
      !isRetired(note, now) &&
      (note.featureFlag === undefined || growthbook?.isOn(note.featureFlag)) &&
      !isDismissed(noteId)
    );
  });
  const shownId = isClient ? id : undefined;

  useEffect(() => {
    if (shownId) logEvent("onboarding_note.shown", { id: shownId, placement });
  }, [shownId, placement]);

  if (!shownId) return null;
  const note: OnboardingNoteConfig = ONBOARDING_NOTES[shownId];
  const actionHref = note.href === "fromSlot" ? href : note.href;

  return (
    <OnboardingNote
      icon={note.icon}
      isNew={note.isNew}
      title={t(`global:onboarding_notes.${shownId}.title`)}
      body={t(`global:onboarding_notes.${shownId}.body`)}
      action={
        actionHref
          ? {
              label: t(`global:onboarding_notes.${shownId}.action_link`),
              href: actionHref,
              onClick: () => logEvent("onboarding_note.action_tapped", { id: shownId, placement }),
            }
          : undefined
      }
      onDismiss={() => {
        logEvent("onboarding_note.dismissed", { id: shownId, placement });
        dismiss(shownId);
      }}
    />
  );
}
