import { SvgIconComponent, TravelExploreOutlined } from "@mui/icons-material";
import { communitiesRoute, myPublicTripsRoute } from "routes";

// Onboarding notes: dismissible tips shown by <OnboardingNoteSlot placement="…" />.
// Add: an entry below + its strings under global onboarding_notes.<id> (title, body, action_link if href is set).
// Show again after a rewrite: rename the id (e.g. _v2).
// Retire: delete the entry and its strings, or let retireAfter pass.

export type OnboardingNotePlacement = "dashboard.publicTrips" | "messages.list" | "community.overview";

export interface OnboardingNoteConfig {
  placements: readonly OnboardingNotePlacement[];
  icon: SvgIconComponent;
  /** Shows a "New" chip next to the title */
  isNew?: boolean;
  /** Optional link shown under the body; "fromSlot" uses the slot's href, e.g. this community's tab */
  href?: string | "fromSlot";
  /** Only shown while this GrowthBook flag is on */
  featureFlag?: string;
  /** Stops showing after this date (YYYY-MM-DD, UTC) */
  retireAfter?: string;
}

// Order matters: a slot shows the first eligible note for its placement.
export const ONBOARDING_NOTES = {
  public_trips_dashboard: {
    placements: ["dashboard.publicTrips"],
    icon: TravelExploreOutlined,
    isNew: true,
    href: communitiesRoute,
    featureFlag: "public_trips_enabled",
    retireAfter: "2027-06-30",
  },
  public_trips_community: {
    placements: ["community.overview"],
    icon: TravelExploreOutlined,
    isNew: true,
    href: "fromSlot",
    featureFlag: "public_trips_enabled",
    retireAfter: "2027-06-30",
  },
  public_trips_messages: {
    placements: ["messages.list"],
    icon: TravelExploreOutlined,
    isNew: true,
    href: myPublicTripsRoute,
    featureFlag: "public_trips_enabled",
    retireAfter: "2027-06-30",
  },
} satisfies Record<string, OnboardingNoteConfig>;

export type OnboardingNoteId = keyof typeof ONBOARDING_NOTES;
