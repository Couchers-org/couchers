import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HostRequestStatus } from "proto/messages_pb";
import { routeToHostRequest } from "routes";
import { service } from "service";
import hostRequest from "test/fixtures/hostRequest";
import publicTrips from "test/fixtures/publicTrips";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { getLiteUser, getUser } from "test/serviceMockDefaults";
import { addDefaultUser, MockedService } from "test/utils";

import PublicTripCard from "./PublicTripCard";

const { t } = i18n;

const getUserMock = service.user.getUser as MockedService<typeof service.user.getUser>;

beforeEach(() => {
  addDefaultUser();
  getUserMock.mockImplementation(getUser);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("PublicTripCard description", () => {
  // Descriptions are written in a plain textarea, so the card has to render the
  // author's line breaks rather than collapsing them into spaces.
  it("keeps the author's line breaks", () => {
    const trip = { ...publicTrips[0], description: "Line one\nLine two\nLine three" };
    render(<PublicTripCard trip={trip} />, { wrapper });

    const description = screen.getByText(/Line one/);
    expect(description.textContent).toBe("Line one\nLine two\nLine three");
    expect(window.getComputedStyle(description).whiteSpace).toBe("pre-line");
  });

  it("toggles a long description with a Show more button", async () => {
    jest.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(200);
    jest.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    const trip = { ...publicTrips[0], description: "A long description." };
    render(<PublicTripCard trip={trip} />, { wrapper });

    const toggle = await screen.findByRole("button", { name: t("publicTrips:trip_card.show_more_action") });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(toggle);

    expect(screen.getByRole("button", { name: t("publicTrips:trip_card.show_less_action") })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});

// the viewer (Funny Cat) is a man; the backend only shows them another gender's same-gender-only trip if they moderate
describe("PublicTripCard moderator hint", () => {
  const hint = () => t("publicTrips:trip_card.visible_as_moderator_indicator");
  const womansTrip = { ...publicTrips[0], user: { ...publicTrips[0].user!, gender: "Woman" } };

  it("says a same-gender-only trip from another gender is only visible to you as a moderator", async () => {
    render(<PublicTripCard trip={{ ...womansTrip, sameGenderOnly: true }} />, { wrapper });

    expect(await screen.findByText(hint())).toBeVisible();
  });

  it("doesn't on a same-gender-only trip from your own gender", async () => {
    const mansTrip = { ...womansTrip, user: { ...womansTrip.user, gender: "Man" }, sameGenderOnly: true };
    render(<PublicTripCard trip={mansTrip} />, { wrapper });

    await screen.findByText(t("publicTrips:trip_card.same_gender_only_indicator"));
    await waitFor(() => expect(getUserMock).toHaveBeenCalled());
    expect(screen.queryByText(hint())).not.toBeInTheDocument();
  });

  it("doesn't on a trip open to everyone", async () => {
    render(<PublicTripCard trip={{ ...womansTrip, sameGenderOnly: false }} />, { wrapper });

    await waitFor(() => expect(getUserMock).toHaveBeenCalled());
    expect(screen.queryByText(hint())).not.toBeInTheDocument();
  });
});

// the default user (Funny Cat, id 1) owns trip 6; users 2-5 are hosts who invited them
describe("PublicTripCard invitations", () => {
  const myTrip = { ...publicTrips.find((trip) => trip.tripId === 6)!, offersCount: 4 };
  const invitation = (hostRequestId: number, hostUserId: number) => ({
    ...hostRequest,
    hostRequestId,
    hostUserId,
    surferUserId: 1,
    publicTripId: myTrip.tripId,
    status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
    fromDate: "2099-01-01",
    toDate: "2099-01-05",
  });
  const invitations = [invitation(11, 2), invitation(12, 3), invitation(13, 4), invitation(14, 5)];

  beforeEach(() => {
    (service.user.getLiteUser as jest.Mock).mockImplementation(getLiteUser);
  });

  it("lists each host's invitation, linking to its conversation, with the rest behind Show all", async () => {
    render(<PublicTripCard trip={myTrip} ownerView invitations={invitations} />, { wrapper });
    const user = userEvent.setup();

    expect(await screen.findByRole("link", { name: /Funny Dog/ })).toHaveAttribute("href", routeToHostRequest(11));
    expect(await screen.findByRole("link", { name: /Funny Kid/ })).toHaveAttribute("href", routeToHostRequest(12));
    expect(await screen.findByRole("link", { name: /Funny Chicken/ })).toHaveAttribute("href", routeToHostRequest(13));
    expect(screen.queryByRole("link", { name: /Friendly Cow/ })).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: t("publicTrips:trip_card.show_all_invitations_button", { count: 4 }) }),
    );
    expect(await screen.findByRole("link", { name: /Friendly Cow/ })).toHaveAttribute("href", routeToHostRequest(14));
  });

  it("elsewhere, links the invitation count to the trip on My public trips", () => {
    render(<PublicTripCard trip={myTrip} ownerView />, { wrapper });

    expect(
      screen.getByRole("link", { name: t("publicTrips:trip_card.invitations_count", { count: 4 }) }),
    ).toHaveAttribute("href", `/public-trips#public-trip-${myTrip.tripId}`);
  });
});
