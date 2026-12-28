import en from "resources/locales/en.json";

import { ONBOARDING_NOTES, OnboardingNoteConfig } from "./notes";

const strings = en.onboarding_notes as Record<string, Record<string, string> | string>;

describe("ONBOARDING_NOTES", () => {
  it.each(Object.entries(ONBOARDING_NOTES))("%s has its strings", (id, config: OnboardingNoteConfig) => {
    const noteStrings = strings[id];
    expect(noteStrings).toEqual(expect.objectContaining({ title: expect.any(String), body: expect.any(String) }));
    if (config.href) {
      expect(noteStrings).toEqual(expect.objectContaining({ action_link: expect.any(String) }));
    }
  });
});
