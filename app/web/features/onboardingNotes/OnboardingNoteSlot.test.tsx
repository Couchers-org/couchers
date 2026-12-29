import { TravelExploreOutlined } from "@mui/icons-material";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { logEvent } from "features/analytics/eventCollector";
import { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";

import { OnboardingNotePlacement } from "./notes";
import OnboardingNoteSlot from "./OnboardingNoteSlot";

const { t } = i18n;

jest.mock("features/analytics/eventCollector", () => ({ logEvent: jest.fn() }));

// a stand-in list, so the slot's rules are tested independently of the real notes
jest.mock("./notes", () => ({
  ONBOARDING_NOTES: {
    flagged_note: {
      placements: ["dashboard.publicTrips"],
      icon: TravelExploreOutlined,
      featureFlag: "test_flag",
    },
    retired_note: {
      placements: ["dashboard.publicTrips"],
      icon: TravelExploreOutlined,
      retireAfter: "2020-01-01",
    },
    first_note: {
      placements: ["dashboard.publicTrips", "messages.list"],
      icon: TravelExploreOutlined,
      href: "/somewhere",
    },
    second_note: {
      placements: ["dashboard.publicTrips"],
      icon: TravelExploreOutlined,
    },
    page_link_note: {
      placements: ["community.overview"],
      icon: TravelExploreOutlined,
      href: "fromSlot",
    },
  },
}));

const STORAGE_KEY = "onboardingNotes.dismissed";
const dismissLabel = t("global:onboarding_notes.dismiss_button_a11y");

function renderSlot(placement: OnboardingNotePlacement, flags: Record<string, boolean> = {}, href?: string) {
  const features = Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, { defaultValue: v }]));
  const { wrapper } = getHookWrapperWithClient(features);
  return render(<OnboardingNoteSlot placement={placement} href={href} />, { wrapper });
}

describe("OnboardingNoteSlot", () => {
  beforeEach(() => {
    jest.mocked(logEvent).mockClear();
  });

  it("shows the first eligible note, skipping ones whose flag is off or that are retired", async () => {
    renderSlot("dashboard.publicTrips");

    expect(await screen.findByRole("heading", { name: /first_note/ })).toBeVisible();
    expect(screen.queryByRole("heading", { name: /flagged_note|retired_note|second_note/ })).not.toBeInTheDocument();
  });

  it("shows a note whose flag is on", async () => {
    renderSlot("dashboard.publicTrips", { test_flag: true });

    expect(await screen.findByRole("heading", { name: /flagged_note/ })).toBeVisible();
  });

  it("shows the next note once one is dismissed, and remembers it", async () => {
    const { unmount } = renderSlot("dashboard.publicTrips");

    await userEvent.click(await screen.findByRole("button", { name: dismissLabel }));

    expect(await screen.findByRole("heading", { name: /second_note/ })).toBeVisible();
    expect(logEvent).toHaveBeenCalledWith("onboarding_note.dismissed", {
      id: "first_note",
      placement: "dashboard.publicTrips",
    });

    unmount();
    renderSlot("messages.list");
    // first_note is the only note here, and it's dismissed everywhere
    expect(screen.queryByRole("button", { name: dismissLabel })).not.toBeInTheDocument();
  });

  it("logs when a note is shown and when its link is tapped", async () => {
    renderSlot("messages.list");

    await userEvent.click(await screen.findByRole("link", { name: /first_note/ }));

    expect(logEvent).toHaveBeenCalledWith("onboarding_note.shown", {
      id: "first_note",
      placement: "messages.list",
    });
    expect(logEvent).toHaveBeenCalledWith("onboarding_note.action_tapped", {
      id: "first_note",
      placement: "messages.list",
    });
  });

  it("links a page-linked note to the href its slot passes", async () => {
    renderSlot("community.overview", {}, "/community/1/berlin/public-trips");

    expect(await screen.findByRole("link", { name: /page_link_note/ })).toHaveAttribute(
      "href",
      "/community/1/berlin/public-trips",
    );
  });

  it("forgets dismissals of notes that no longer exist", async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ removed_note: "2026-01-01T00:00:00Z", second_note: "x" }));

    renderSlot("dashboard.publicTrips");
    await screen.findByRole("heading", { name: /first_note/ });

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}")).toEqual({ second_note: "x" });
  });
});
