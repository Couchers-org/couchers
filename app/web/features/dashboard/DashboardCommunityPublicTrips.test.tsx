import { render, screen } from "@testing-library/react";
import { service } from "service";
import publicTrips from "test/fixtures/publicTrips";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { getDashboard } from "test/serviceMockDefaults";

import DashboardCommunityPublicTrips from "./DashboardCommunityPublicTrips";

const { t } = i18n;

const getDashboardMock = service.screens.getDashboard as jest.MockedFunction<typeof service.screens.getDashboard>;

function mockTrips(trips: typeof publicTrips) {
  getDashboardMock.mockImplementation(() =>
    getDashboard({ communityPublicTrips: { publicTripsList: trips, nextPageToken: "" } }),
  );
}

describe("DashboardCommunityPublicTrips", () => {
  it("shows other members' trips with their community, linking to the community's public trips", async () => {
    mockTrips(publicTrips.slice(0, 2));
    render(<DashboardCommunityPublicTrips />, { wrapper });

    expect(screen.getByRole("heading", { name: t("dashboard:public_trips.community_trips_header") })).toBeVisible();
    const [first] = publicTrips;
    const name = await screen.findByText(first.user!.name);
    expect(name.closest("a")).toHaveAttribute(
      "href",
      `/community/${first.communityId}/${first.communitySlug}/public-trips#public-trip-${first.tripId}`,
    );
    expect(screen.getAllByText(first.communityName)[0]).toBeVisible();
    expect(screen.getByText(publicTrips[1].user!.name)).toBeVisible();
    // the trips come from the dashboard, not a separate request
    expect(service.publicTrips.listMyCommunitiesPublicTrips).not.toHaveBeenCalled();
  });

  it("shows an empty message when there are no trips", async () => {
    mockTrips([]);
    render(<DashboardCommunityPublicTrips />, { wrapper });

    expect(await screen.findByText(t("dashboard:public_trips.community_trips_empty_description"))).toBeVisible();
  });
});
