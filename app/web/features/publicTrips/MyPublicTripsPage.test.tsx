import { render, screen } from "@testing-library/react";
import { communitiesRoute } from "routes";
import { service } from "service";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { addDefaultUser, MockedService } from "test/utils";

import MyPublicTripsPage from "./MyPublicTripsPage";

const { t } = i18n;

const listPublicTripsByUserMock = service.publicTrips.listPublicTripsByUser as MockedService<
  typeof service.publicTrips.listPublicTripsByUser
>;
const listMessageThreadsMock = service.conversations.listMessageThreads as MockedService<
  typeof service.conversations.listMessageThreads
>;

describe("MyPublicTripsPage", () => {
  beforeEach(() => {
    addDefaultUser();
    listMessageThreadsMock.mockResolvedValue({ threadsList: [], nextPageToken: "" } as unknown as Awaited<
      ReturnType<typeof service.conversations.listMessageThreads>
    >);
  });

  it("points you to the communities to post your first trip in", async () => {
    listPublicTripsByUserMock.mockResolvedValue({ publicTripsList: [], nextPageToken: "" });
    render(<MyPublicTripsPage />, { wrapper });

    expect(await screen.findByRole("link", { name: t("dashboard:browse_all_communities") })).toHaveAttribute(
      "href",
      communitiesRoute,
    );
  });
});
