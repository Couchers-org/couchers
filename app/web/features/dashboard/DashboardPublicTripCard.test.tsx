import { render, screen } from "@testing-library/react";
import { PublicTrip } from "features/publicTrips/useListPublicTrips";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import community from "test/fixtures/community.json";
import publicTrips from "test/fixtures/publicTrips";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";

import { DashboardPublicTripCard } from "./DashboardPublicTripCard";

const { t } = i18n;

const getCommunityMock = service.communities.getCommunity as jest.MockedFunction<
  typeof service.communities.getCommunity
>;

function tripFrom(fromOffsetDays: number, toOffsetDays: number): PublicTrip {
  const today = Temporal.Now.plainDateISO();
  return {
    ...publicTrips[0],
    fromDate: today.add({ days: fromOffsetDays }).toString(),
    toDate: today.add({ days: toOffsetDays }).toString(),
  };
}

describe("DashboardPublicTripCard", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2000-01-01T12:00:00Z"));
    getCommunityMock.mockResolvedValue(community);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  // Descriptions are written in a plain textarea, so the teaser has to render the
  // author's line breaks rather than collapsing them into spaces.
  it("keeps the author's line breaks in the description", () => {
    const trip = { ...publicTrips[0], description: "Line one\nLine two\nLine three" };
    render(<DashboardPublicTripCard trip={trip} locale="en" />, { wrapper });

    const description = screen.getByText(/Line one/);
    expect(description.textContent).toBe("Line one\nLine two\nLine three");
    expect(window.getComputedStyle(description).whiteSpace).toBe("pre-line");
  });

  // The dashboard renders the card without isOwnTrip; the community overview passes it.
  describe.each([
    ["on the dashboard", {}],
    ["in the community overview", { isOwnTrip: true }],
  ])("%s", (_name, modeProps) => {
    // Trip dates are local to the trip's timezone, so "now"/"soon" is decided by real instants rather than
    // comparing against the viewer's "today".
    it("shows the now label for a trip that is underway", () => {
      render(<DashboardPublicTripCard trip={tripFrom(-2, 2)} locale="en" {...modeProps} />, { wrapper });

      expect(screen.getByText(t("dashboard:happening_now_pill"))).toBeVisible();
      expect(screen.queryByText(t("dashboard:happening_soon_pill"))).not.toBeInTheDocument();
    });

    it("shows the soon label for a trip starting within 48 hours", () => {
      render(<DashboardPublicTripCard trip={tripFrom(1, 5)} locale="en" {...modeProps} />, { wrapper });

      expect(screen.getByText(t("dashboard:happening_soon_pill"))).toBeVisible();
      expect(screen.queryByText(t("dashboard:happening_now_pill"))).not.toBeInTheDocument();
    });

    it("shows no label for a trip further in the future", () => {
      render(<DashboardPublicTripCard trip={tripFrom(9, 12)} locale="en" {...modeProps} />, { wrapper });

      expect(screen.queryByText(t("dashboard:happening_now_pill"))).not.toBeInTheDocument();
      expect(screen.queryByText(t("dashboard:happening_soon_pill"))).not.toBeInTheDocument();
    });

    it("interprets the trip's dates in the trip's timezone", () => {
      // At 2000-01-01T12:00Z it is already 2000-01-02 in Kiritimati (UTC+14), but not in Amsterdam.
      const trip = tripFrom(1, 5);
      render(
        <DashboardPublicTripCard trip={{ ...trip, timezone: "Pacific/Kiritimati" }} locale="en" {...modeProps} />,
        {
          wrapper,
        },
      );

      expect(screen.getByText(t("dashboard:happening_now_pill"))).toBeVisible();
    });

    // "today" is mocked to 2000-01-01. The \s in these matchers keeps them
    // working whichever space ICU puts either side of the dash (thin today).
    it("shows the trip's date range, naming the month once when it doesn't change", () => {
      render(<DashboardPublicTripCard trip={tripFrom(9, 12)} locale="en" {...modeProps} />, { wrapper });

      expect(screen.getByText(/^10–13 Jan 2000$/)).toBeVisible();
    });

    it("names both months in the date range when the trip spans a month boundary", () => {
      render(<DashboardPublicTripCard trip={tripFrom(25, 35)} locale="en" {...modeProps} />, { wrapper });

      expect(screen.getByText(/^26 Jan\s–\s5 Feb 2000$/)).toBeVisible();
    });
  });
});
