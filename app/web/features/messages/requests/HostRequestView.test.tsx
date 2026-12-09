// Installs a mock IntersectionObserver for the messages' on-visible hook.
import "react-intersection-observer/test-utils";

import { render, screen } from "@testing-library/react";
import { RpcError, StatusCode } from "grpc-web";
import { localizeDateRange } from "i18n/datetimes";
import { HostRequestStatus } from "proto/messages_pb";
import { PublicTrip } from "proto/public_trips_pb";
import { HostRequest } from "proto/requests_pb";
import { routeToCommunity } from "routes";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import hostRequest from "test/fixtures/hostRequest";
import publicTrips from "test/fixtures/publicTrips";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { getLiteUser } from "test/serviceMockDefaults";
import { addDefaultUser, MockedService } from "test/utils";

import HostRequestView from "./HostRequestView";

const { t } = i18n;

const getHostRequestMock = service.requests.getHostRequest as MockedService<typeof service.requests.getHostRequest>;
const getHostRequestMessagesMock = service.requests.getHostRequestMessages as MockedService<
  typeof service.requests.getHostRequestMessages
>;
const getPublicTripMock = service.publicTrips.getPublicTrip as MockedService<typeof service.publicTrips.getPublicTrip>;
const getLiteUserMock = service.user.getLiteUser as jest.Mock;
const getAvailableReferencesMock = service.references.getAvailableReferences as MockedService<
  typeof service.references.getAvailableReferences
>;

const CURRENT_USER = 1;
const OTHER_USER = 2;

// The viewer is always user 1; which role they hold is set by surfer/hostUserId,
// exactly as the backend's generated stay-role columns deliver them.
function renderView(overrides: Partial<HostRequest.AsObject>) {
  // The respond controls only render for a stay that hasn't happened yet, so keep
  // the dates far enough ahead that the tests can't rot.
  getHostRequestMock.mockResolvedValue({
    ...hostRequest,
    fromDate: "2099-01-01",
    toDate: "2099-01-05",
    ...overrides,
  });
  render(<HostRequestView hostRequestId={hostRequest.hostRequestId} />, { wrapper });
}

beforeEach(() => {
  addDefaultUser(CURRENT_USER);
  getLiteUserMock.mockImplementation(getLiteUser);
  getHostRequestMessagesMock.mockResolvedValue({ messagesList: [], lastMessageId: 0, noMore: true });
  // Rendered in the footer by HostRequestReferenceCard; unmocked it errors the query and adds noise
  // that could hide a real failure.
  getAvailableReferencesMock.mockResolvedValue({ canWriteFriendReference: false, availableWriteReferencesList: [] });
});

// A normal request: the surfer wrote it, so the host is the one who accepts.
describe("HostRequestView — normal request", () => {
  it("gives the host the accept/decline card", async () => {
    renderView({
      hostUserId: CURRENT_USER,
      surferUserId: OTHER_USER,
      publicTripId: 0,
      status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
    });

    expect(await screen.findByRole("button", { name: t("global:accept") })).toBeVisible();
    expect(screen.queryByRole("button", { name: t("messages:withdraw_invitation_button") })).not.toBeInTheDocument();
  });

  it("does not give the surfer an accept button while pending", async () => {
    renderView({
      hostUserId: OTHER_USER,
      surferUserId: CURRENT_USER,
      publicTripId: 0,
      status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
    });

    expect(await screen.findByText("2099", { exact: false })).toBeVisible();
    expect(screen.queryByRole("button", { name: t("global:accept") })).not.toBeInTheDocument();
  });
});

// A public-trip offer inverts it: the surfer already posted the trip, and the
// host is the one making the offer, so the surfer is the one who accepts.
describe("HostRequestView — public-trip offer", () => {
  it("gives the offering host the withdraw card, never accept/decline", async () => {
    renderView({
      hostUserId: CURRENT_USER,
      surferUserId: OTHER_USER,
      publicTripId: 7,
      status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
    });

    expect(await screen.findByText(t("messages:invitation_sent_box_title"))).toBeVisible();
    expect(screen.getByRole("button", { name: t("messages:withdraw_invitation_button") })).toBeVisible();
    expect(screen.queryByRole("button", { name: t("global:accept") })).not.toBeInTheDocument();
  });

  it("gives the travelling surfer accept/decline, never withdraw", async () => {
    renderView({
      hostUserId: OTHER_USER,
      surferUserId: CURRENT_USER,
      publicTripId: 7,
      status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
    });

    expect(await screen.findByRole("button", { name: t("global:accept") })).toBeVisible();
    expect(screen.queryByRole("button", { name: t("messages:withdraw_invitation_button") })).not.toBeInTheDocument();
    expect(screen.queryByText(t("messages:invitation_sent_box_title"))).not.toBeInTheDocument();
  });

  it("lets the offering host confirm once the surfer has accepted", async () => {
    renderView({
      hostUserId: CURRENT_USER,
      surferUserId: OTHER_USER,
      publicTripId: 7,
      status: HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED,
    });

    expect(await screen.findByRole("button", { name: t("messages:confirm_request_button_text") })).toBeVisible();
    expect(screen.getByRole("button", { name: t("messages:withdraw_invitation_button") })).toBeVisible();
  });

  it("shows the surfer a confirmation, not a confirm button, once they've accepted", async () => {
    renderView({
      hostUserId: OTHER_USER,
      surferUserId: CURRENT_USER,
      publicTripId: 7,
      status: HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED,
    });

    expect(
      await screen.findByText(t("messages:invitation_accept_confirmation", { name: "Funny" }), { exact: false }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: t("messages:confirm_request_button_text") })).not.toBeInTheDocument();
  });
});

describe("HostRequestView — public trip description", () => {
  const description = "Travelling through by train, would love to meet locals!";
  const tripDates = localizeDateRange(
    Temporal.PlainDateTime.from("2099-01-01"),
    Temporal.PlainDateTime.from("2099-01-20"),
    "en",
    { abbreviate: true },
  );
  const caption = t("messages:host_request_view.public_trip_original_message_with_dates", { date_range: tripDates });
  const datesDiffer = t("messages:host_request_view.public_trip_dates_differ", { date_range: tripDates });

  // the trip is the surfer's; the offer is for 1-5 Jan (see renderView)
  function renderOffer(
    { hostUserId, surferUserId }: { hostUserId: number; surferUserId: number },
    trip: Partial<PublicTrip.AsObject> = {},
  ) {
    getPublicTripMock.mockResolvedValue({
      ...publicTrips[0],
      tripId: 7,
      user: { ...publicTrips[0].user!, userId: surferUserId },
      description,
      fromDate: "2099-01-01",
      toDate: "2099-01-20",
      ...trip,
    });
    renderView({ hostUserId, surferUserId, publicTripId: 7, status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING });
  }

  it("starts the host's conversation with the traveller's trip, labelled with its dates", async () => {
    renderOffer({ hostUserId: CURRENT_USER, surferUserId: OTHER_USER });

    expect(await screen.findByText(description)).toBeVisible();
    expect(screen.getByText(caption)).toBeVisible();
    expect(getPublicTripMock).toHaveBeenCalledWith(7);
  });

  it("shows the traveller their own trip too", async () => {
    renderOffer({ hostUserId: OTHER_USER, surferUserId: CURRENT_USER });

    expect(await screen.findByText(description)).toBeVisible();
    expect(screen.getByText(caption)).toBeVisible();
  });

  it("notes the trip's dates up top when the offered dates differ", async () => {
    renderOffer({ hostUserId: OTHER_USER, surferUserId: CURRENT_USER });

    expect(await screen.findByText(datesDiffer)).toBeVisible();
  });

  it("doesn't note the trip's dates when the offer matches them", async () => {
    renderOffer({ hostUserId: OTHER_USER, surferUserId: CURRENT_USER }, { toDate: "2099-01-05" });

    await screen.findByText(description);
    expect(
      screen.queryByText(t("messages:host_request_view.public_trip_dates_differ", { date_range: "" }), {
        exact: false,
      }),
    ).not.toBeInTheDocument();
  });

  it("labels the host's offer message with the offered dates", async () => {
    getHostRequestMessagesMock.mockResolvedValue({
      messagesList: [
        {
          messageId: 5,
          authorUserId: OTHER_USER,
          time: { seconds: 1700000000, nanos: 0 },
          text: { text: "I can host you!" },
        },
      ],
      lastMessageId: 5,
      noMore: true,
    } as Awaited<ReturnType<typeof service.requests.getHostRequestMessages>>);
    renderOffer({ hostUserId: OTHER_USER, surferUserId: CURRENT_USER });
    const offeredDates = localizeDateRange(
      Temporal.PlainDateTime.from("2099-01-01"),
      Temporal.PlainDateTime.from("2099-01-05"),
      "en",
      { abbreviate: true },
    );

    expect(await screen.findByText("I can host you!")).toBeVisible();
    expect(
      screen.getByText(
        `${t("messages:host_request_view.public_trip_offer_message_with_dates", { date_range: offeredDates })} ·`,
      ),
    ).toBeVisible();
  });

  it("says the trip is no longer available when the viewer can't see it, keeping the conversation", async () => {
    getHostRequestMessagesMock.mockResolvedValue({
      messagesList: [
        {
          messageId: 5,
          authorUserId: CURRENT_USER,
          time: { seconds: 1700000000, nanos: 0 },
          text: { text: "I can host you!" },
        },
      ],
      lastMessageId: 5,
      noMore: true,
    } as Awaited<ReturnType<typeof service.requests.getHostRequestMessages>>);
    renderOffer({ hostUserId: CURRENT_USER, surferUserId: OTHER_USER });
    // e.g. the traveller made it same-gender-only after the offer
    getPublicTripMock.mockRejectedValue(new RpcError(StatusCode.NOT_FOUND, "Public trip not found.", {}));

    expect(await screen.findByText(t("messages:host_request_view.public_trip_unavailable"))).toBeVisible();
    expect(screen.getByText("I can host you!")).toBeVisible();
    expect(screen.queryByText(description)).not.toBeInTheDocument();
    expect(
      screen.queryByText(t("messages:host_request_view.public_trip_dates_differ", { date_range: "" }), {
        exact: false,
      }),
    ).not.toBeInTheDocument();
  });

  it("tags the traveller's conversation as surfing on a public trip, and links them to their trip on My public trips", async () => {
    renderOffer({ hostUserId: OTHER_USER, surferUserId: CURRENT_USER });

    expect(await screen.findByText(t("messages:host_request_item.public_trip_surfing_chip"))).toBeVisible();
    expect(await screen.findByRole("link", { name: t("messages:host_request_view.view_trip_link") })).toHaveAttribute(
      "href",
      "/public-trips#public-trip-7",
    );
  });

  it("tags the host's conversation as hosting on a public trip, and links them to the trip on its community's page", async () => {
    renderOffer({ hostUserId: CURRENT_USER, surferUserId: OTHER_USER });

    expect(await screen.findByText(t("messages:host_request_item.public_trip_hosting_chip"))).toBeVisible();
    expect(await screen.findByRole("link", { name: t("messages:host_request_view.view_trip_link") })).toHaveAttribute(
      "href",
      `${routeToCommunity(publicTrips[0].communityId, publicTrips[0].communitySlug, "public-trips")}#public-trip-7`,
    );
  });

  it("doesn't show a trip on normal requests", async () => {
    renderView({
      hostUserId: CURRENT_USER,
      surferUserId: OTHER_USER,
      publicTripId: 0,
      status: HostRequestStatus.HOST_REQUEST_STATUS_PENDING,
    });

    await screen.findByRole("button", { name: t("global:accept") });
    expect(getPublicTripMock).not.toHaveBeenCalled();
    expect(screen.queryByText(caption)).not.toBeInTheDocument();
  });
});
