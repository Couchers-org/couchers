import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mockRouter from "next-router-mock";
import { PublicTrip, PublicTripStatus } from "proto/public_trips_pb";
import { publicTripAnchorId, routeToHostRequest } from "routes";
import { service } from "service";
import community from "test/fixtures/community.json";
import publicTrips from "test/fixtures/publicTrips";
import wrapper, { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";
import { getAccountInfo } from "test/serviceMockDefaults";
import { addDefaultUser, createMatchMedia, MockedService } from "test/utils";
import { publicTripOfferMinLength } from "utils/validation";

import PublicTripsSection from "./PublicTripsSection";

const { t } = i18n;

// Use the Desktop variants so userEvent interactions (typing into dates) work
// the same way they do in the Create Event tests.
jest.mock("@mui/x-date-pickers", () => ({
  ...jest.requireActual("@mui/x-date-pickers"),
  DatePicker: jest.requireActual("@mui/x-date-pickers").DesktopDatePicker,
}));

const listPublicTripsMock = service.publicTrips.listPublicTrips as MockedService<
  typeof service.publicTrips.listPublicTrips
>;
const createPublicTripMock = service.publicTrips.createPublicTrip as MockedService<
  typeof service.publicTrips.createPublicTrip
>;
const updatePublicTripMock = service.publicTrips.updatePublicTrip as MockedService<
  typeof service.publicTrips.updatePublicTrip
>;
const getAccountInfoMock = service.account.getAccountInfo as MockedService<typeof service.account.getAccountInfo>;
const listPublicTripsByUserMock = service.publicTrips.listPublicTripsByUser as MockedService<
  typeof service.publicTrips.listPublicTripsByUser
>;
const offerToHostMock = service.publicTrips.offerToHost as MockedService<typeof service.publicTrips.offerToHost>;

const postingWrapper = (posting = true) =>
  getHookWrapperWithClient({ public_trips_posting_enabled: { defaultValue: posting } }).wrapper;

// Use a real fixture description to satisfy the 150-utf16 min-length check.
const VALID_DESCRIPTION = publicTrips[0].description;

// DDMMYYYY strings a few days / a week out from real-today, for typing into
// the desktop date picker. Not frozen, since MUI Dialog transitions don't
// advance under jest fake timers.
function dateOffset(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const yyyy = d.getFullYear();
  return {
    keystrokes: `${dd}${mm}${yyyy}`,
    isoDate: `${yyyy}-${mm}-${dd}`,
  };
}

// The fixture trips use static (now-past) dates; an offerable trip must be
// active and in the future so its Offer-to-host button isn't dimmed/disabled.
function activeTrip(trip: PublicTrip.AsObject): PublicTrip.AsObject {
  return {
    ...trip,
    status: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
    fromDate: dateOffset(7).isoDate,
    toDate: dateOffset(14).isoDate,
  };
}

describe("PublicTripsSection", () => {
  beforeEach(() => {
    addDefaultUser();
    getAccountInfoMock.mockImplementation(getAccountInfo);
    listPublicTripsMock.mockResolvedValue({
      publicTripsList: publicTrips,
      nextPageToken: "",
    });
  });

  describe("listing", () => {
    it("renders public trips for the community", async () => {
      render(<PublicTripsSection community={community} />, { wrapper });

      // Each fixture trip shows up by its traveler's name; Funny Kid is unique
      // whereas Funny Dog appears twice in the fixture.
      expect(await screen.findByText("Funny Kid")).toBeVisible();
      expect(screen.getAllByText("Funny Dog")).toHaveLength(2);
      expect(screen.getByText("Funny Chicken")).toBeVisible();

      expect(listPublicTripsMock).toHaveBeenCalledWith({
        communityId: community.communityId,
        pageToken: undefined,
        pageSize: 10,
      });
    });

    it("shows the same-gender-only indicator on trips that have sameGenderOnly set", async () => {
      render(<PublicTripsSection community={community} />, { wrapper });

      // Trips 1 and 4 in the fixture both have sameGenderOnly: true
      const indicators = await screen.findAllByText(t("publicTrips:trip_card.same_gender_only_indicator"));
      expect(indicators).toHaveLength(2);
      indicators.forEach((el) => expect(el).toBeVisible());
    });

    it("shows an empty-state message when there are no trips", async () => {
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: [],
        nextPageToken: "",
      });

      render(<PublicTripsSection community={community} />, { wrapper });

      expect(await screen.findByText(t("publicTrips:trip_list.empty_placeholder"))).toBeVisible();
    });

    it("hides the pagination controls when there is only one page", async () => {
      render(<PublicTripsSection community={community} />, { wrapper });

      expect(await screen.findByText("Funny Kid")).toBeVisible();
      expect(
        screen.queryByRole("button", { name: t("publicTrips:trip_list.pagination.next_button") }),
      ).not.toBeInTheDocument();
    });

    it("shows the pagination controls when there is another page", async () => {
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: publicTrips,
        nextPageToken: "next",
      });

      render(<PublicTripsSection community={community} />, { wrapper });

      expect(
        await screen.findByRole("button", { name: t("publicTrips:trip_list.pagination.next_button") }),
      ).toBeEnabled();
      expect(
        screen.getByRole("button", { name: t("publicTrips:trip_list.pagination.previous_button") }),
      ).toBeDisabled();
    });
  });

  describe("posting before it opens to everyone", () => {
    it("disables creating for people who can't post yet, says it opens soon, and lets them offer to host", async () => {
      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper(false) });

      expect(await screen.findByText(t("publicTrips:posting.opens_title"))).toBeVisible();
      expect(screen.getByRole("link", { name: t("publicTrips:posting.patron_link") })).toHaveAttribute(
        "href",
        "/donate",
      );
      expect(screen.getByRole("button", { name: t("publicTrips:create_trip_button") })).toBeDisabled();
      await screen.findByText("Funny Kid");
      expect(screen.getAllByRole("button", { name: "Offer to host" }).length).toBeGreaterThan(0);
    });

    it("shows no posting notice to people who can post", async () => {
      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });

      expect(await screen.findByRole("button", { name: t("publicTrips:create_trip_button") })).toBeVisible();
      expect(screen.queryByText(t("publicTrips:posting.opens_title"))).not.toBeInTheDocument();
    });
  });

  describe("create", () => {
    beforeEach(() => {
      // keep the default user's (id 1) own trip out of the way
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: publicTrips.filter((t) => t.user?.userId !== 1),
        nextPageToken: "",
      });
      createPublicTripMock.mockResolvedValue(publicTrips[0]);
    });

    it("opens the create dialog with the community name pre-filled", async () => {
      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });
      const user = userEvent.setup();

      await user.click(
        await screen.findByRole("button", {
          name: t("publicTrips:create_trip_button"),
        }),
      );

      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent(t("publicTrips:create_edit_dialog.create_title"));
      // Location label + community name should both render inside the dialog
      expect(dialog).toHaveTextContent(t("publicTrips:create_edit_dialog.location_label"));
      expect(dialog).toHaveTextContent(community.name);
    });

    it("opens the create form as a bottom sheet on phones, which can be cancelled", async () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = createMatchMedia(375);
      try {
        render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });
        const user = userEvent.setup();

        await user.click(await screen.findByRole("button", { name: t("publicTrips:create_trip_button") }));

        const title = await screen.findByRole("heading", { name: t("publicTrips:create_edit_dialog.create_title") });
        expect(title).toBeVisible();
        // the sheet's drawer, not the desktop dialog
        expect(title.closest(".MuiDrawer-paper")).not.toBeNull();
        await user.click(screen.getByRole("button", { name: t("global:cancel") }));
        await waitFor(() => expect(title).not.toBeVisible());
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it("shows the profile-incomplete dialog instead when profile isn't complete", async () => {
      getAccountInfoMock.mockImplementation(async () => ({
        ...(await getAccountInfo()),
        profileComplete: false,
      }));

      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });
      const user = userEvent.setup();

      // Wait for accountInfo to resolve so the handler picks it up
      await screen.findByRole("button", {
        name: t("publicTrips:create_trip_button"),
      });

      await user.click(
        screen.getByRole("button", {
          name: t("publicTrips:create_trip_button"),
        }),
      );

      // Profile-incomplete dialog uses the "create a public trip" action text
      expect(
        await screen.findByText(
          /complete your profile/i,
          { selector: "h2" }, // DialogTitle
        ),
      ).toBeVisible();
      // The create-trip form should NOT be present (description textarea is
      // unique to it, unlike the "Create public trip" text which also labels
      // the button that triggered this flow).
      expect(screen.queryByLabelText(t("publicTrips:create_edit_dialog.description.label"))).not.toBeInTheDocument();
    });

    it("blocks submission of a description shorter than the minimum", async () => {
      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });
      const user = userEvent.setup();

      await user.click(
        await screen.findByRole("button", {
          name: t("publicTrips:create_trip_button"),
        }),
      );

      const descriptionField = await screen.findByLabelText(t("publicTrips:create_edit_dialog.description.label"));
      await user.type(descriptionField, "too short");

      await user.click(
        screen.getByRole("button", {
          name: t("publicTrips:create_edit_dialog.create_submit_button"),
        }),
      );

      // Service should NOT have been called — form validation blocked it
      expect(createPublicTripMock).not.toHaveBeenCalled();
    });

    it.skip("submits valid form data to createPublicTrip and closes the dialog", async () => {
      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });
      const user = userEvent.setup();

      await user.click(
        await screen.findByRole("button", {
          name: t("publicTrips:create_trip_button"),
        }),
      );

      // Arrival / departure dates via the desktop date picker's typed entry.
      // MUI DesktopDatePicker exposes a role="group" wrapper per field.
      const arrival = dateOffset(5);
      const departure = dateOffset(10);

      const arrivalGroup = await screen.findByRole("group", {
        name: t("publicTrips:create_edit_dialog.from_date.label"),
      });
      await user.click(arrivalGroup);
      await user.keyboard("{Control>}a{/Control}");
      await user.keyboard(arrival.keystrokes);

      const departureGroup = await screen.findByRole("group", {
        name: t("publicTrips:create_edit_dialog.to_date.label"),
      });
      await user.click(departureGroup);
      await user.keyboard("{Control>}a{/Control}");
      await user.keyboard(departure.keystrokes);

      await user.type(screen.getByLabelText(t("publicTrips:create_edit_dialog.description.label")), VALID_DESCRIPTION);

      await user.click(
        screen.getByRole("button", {
          name: t("publicTrips:create_edit_dialog.create_submit_button"),
        }),
      );

      await waitFor(() => {
        expect(createPublicTripMock).toHaveBeenCalledTimes(1);
      });
      const sent = createPublicTripMock.mock.calls[0][0];
      expect(sent).toMatchObject({
        communityId: community.communityId,
        description: VALID_DESCRIPTION,
        sameGenderOnly: false,
      });
      expect(sent.fromDate.toString()).toBe(arrival.isoDate);
      expect(sent.toDate.toString()).toBe(departure.isoDate);

      // Dialog closes on success
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
    });
  });

  // TDD placeholders for flows not yet built on the frontend.
  // The backend supports these via UpdatePublicTrip and OfferToHost.

  describe("your own trips", () => {
    const myTrip = { ...activeTrip(publicTrips.find((trip) => trip.user?.userId === 1)!), tripId: 99 };

    it("still lets you create another trip, and links to your trips", async () => {
      listPublicTripsByUserMock.mockResolvedValue({ publicTripsList: [myTrip], nextPageToken: "" });
      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });

      expect(await screen.findByRole("link", { name: t("publicTrips:view_my_trips_button") })).toHaveAttribute(
        "href",
        "/public-trips",
      );
      expect(screen.getByRole("button", { name: t("publicTrips:create_trip_button") })).toBeVisible();
    });

    it("doesn't link to your trips when you have none", async () => {
      listPublicTripsByUserMock.mockResolvedValue({ publicTripsList: [], nextPageToken: "" });
      render(<PublicTripsSection community={community} />, { wrapper: postingWrapper() });

      expect(await screen.findByRole("button", { name: t("publicTrips:create_trip_button") })).toBeVisible();
      await screen.findByText("Funny Kid");
      expect(screen.queryByRole("link", { name: t("publicTrips:view_my_trips_button") })).not.toBeInTheDocument();
    });
  });

  describe("update", () => {
    it("shows an Edit action on the user's own upcoming trip", async () => {
      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      const moreButton = await screen.findByTestId("public-trip-6-more-options");
      await user.click(moreButton);

      expect(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.edit_button") })).toBeVisible();
    });

    it("lets you save a trip that's already started without changing its arrival date", async () => {
      const started = {
        ...publicTrips.find((trip) => trip.tripId === 6)!,
        status: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
        fromDate: dateOffset(-2).isoDate,
        toDate: dateOffset(5).isoDate,
        description: VALID_DESCRIPTION,
      };
      listPublicTripsMock.mockResolvedValue({ publicTripsList: [started], nextPageToken: "" });
      updatePublicTripMock.mockResolvedValue(started);
      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      await user.click(await screen.findByTestId("public-trip-6-more-options"));
      await user.click(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.edit_button") }));
      await user.click(
        await screen.findByRole("button", { name: t("publicTrips:create_edit_dialog.edit_submit_button") }),
      );

      await waitFor(() => expect(updatePublicTripMock).toHaveBeenCalledTimes(1));
      expect(updatePublicTripMock.mock.calls[0][0].fromDate?.toString()).toBe(started.fromDate);
      expect(screen.queryByText(t("publicTrips:create_edit_dialog.from_date.past_error"))).not.toBeInTheDocument();
    });

    it("flags moving a trip's arrival into the past as soon as it's picked", async () => {
      const started = {
        ...publicTrips.find((trip) => trip.tripId === 6)!,
        status: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
        fromDate: dateOffset(-2).isoDate,
        toDate: dateOffset(5).isoDate,
        description: VALID_DESCRIPTION,
      };
      listPublicTripsMock.mockResolvedValue({ publicTripsList: [started], nextPageToken: "" });
      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      await user.click(await screen.findByTestId("public-trip-6-more-options"));
      await user.click(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.edit_button") }));
      await user.click(await screen.findByRole("group", { name: t("publicTrips:create_edit_dialog.from_date.label") }));
      await user.keyboard("{Control>}a{/Control}");
      await user.keyboard(dateOffset(-1).keystrokes);

      expect(await screen.findByText(t("publicTrips:create_edit_dialog.from_date.past_error"))).toBeVisible();
    });

    it("on phones, saves the trip whose edit sheet is open when you have several trips", async () => {
      const firstTrip = { ...activeTrip(publicTrips[5]), description: VALID_DESCRIPTION };
      const secondTrip = { ...firstTrip, tripId: 7 };
      listPublicTripsMock.mockResolvedValue({ publicTripsList: [firstTrip, secondTrip], nextPageToken: "" });
      updatePublicTripMock.mockResolvedValue(secondTrip);
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = createMatchMedia(375);
      try {
        render(<PublicTripsSection community={community} />, { wrapper });
        const user = userEvent.setup();

        await user.click(await screen.findByTestId("public-trip-7-more-options"));
        await user.click(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.edit_button") }));

        const title = await screen.findByRole("heading", { name: t("publicTrips:create_edit_dialog.edit_title") });
        const sheet = title.closest<HTMLElement>(".MuiDrawer-paper")!;
        await user.click(
          within(sheet).getByRole("button", { name: t("publicTrips:create_edit_dialog.edit_submit_button") }),
        );

        await waitFor(() => expect(updatePublicTripMock).toHaveBeenCalledTimes(1));
        expect(updatePublicTripMock).toHaveBeenCalledWith(expect.objectContaining({ tripId: 7 }));
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it.skip("submits updated dates/description to updatePublicTrip and refetches the list", async () => {
      updatePublicTripMock.mockResolvedValue(publicTrips[5]);
      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      const moreButton = await screen.findByTestId("public-trip-6-more-options");
      await user.click(moreButton);
      await user.click(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.edit_button") }));

      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent(t("publicTrips:create_edit_dialog.edit_title"));

      const descriptionField = within(dialog).getByLabelText(t("publicTrips:create_edit_dialog.description.label"));
      await user.clear(descriptionField);
      await user.type(descriptionField, VALID_DESCRIPTION);

      await user.click(
        within(dialog).getByRole("button", {
          name: t("publicTrips:create_edit_dialog.edit_submit_button"),
        }),
      );

      await waitFor(() => {
        expect(updatePublicTripMock).toHaveBeenCalledTimes(1);
      });
      expect(updatePublicTripMock).toHaveBeenCalledWith(
        expect.objectContaining({
          tripId: 6,
          description: VALID_DESCRIPTION,
        }),
      );

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
    });
  });

  describe("close / reopen", () => {
    it("calls updatePublicTrip with status=CLOSED when the owner closes a trip", async () => {
      updatePublicTripMock.mockResolvedValue(publicTrips[5]);
      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      const moreButton = await screen.findByTestId("public-trip-6-more-options");
      await user.click(moreButton);
      await user.click(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.close_button") }));

      const confirmDialog = await screen.findByRole("dialog");
      expect(confirmDialog).toHaveTextContent(t("publicTrips:close_dialog.title"));

      await user.click(
        within(confirmDialog).getByRole("button", {
          name: t("publicTrips:close_dialog.confirm_button"),
        }),
      );

      await waitFor(() => {
        expect(updatePublicTripMock).toHaveBeenCalledWith({
          tripId: 6,
          status: PublicTripStatus.PUBLIC_TRIP_STATUS_CLOSED,
        });
      });
    });

    it("calls updatePublicTrip with status=SEARCHING_FOR_HOST when the owner reopens a closed trip, then shows close option", async () => {
      const futureDates = {
        fromDate: dateOffset(5).isoDate,
        toDate: dateOffset(30).isoDate,
      };
      const closedFutureTrip = {
        ...publicTrips[5],
        ...futureDates,
        status: PublicTripStatus.PUBLIC_TRIP_STATUS_CLOSED,
      };
      // First load shows the closed trip; after the mutation invalidates the
      // query, the refetch returns it as active (no status override → fixture
      // string value → isClosed=false).
      const searchingTrip = { ...publicTrips[5], ...futureDates };
      listPublicTripsMock.mockResolvedValueOnce({
        publicTripsList: [...publicTrips.slice(0, 5), closedFutureTrip],
        nextPageToken: "",
      });
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: [...publicTrips.slice(0, 5), searchingTrip],
        nextPageToken: "",
      });

      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      await user.click(await screen.findByTestId("public-trip-6-more-options"));
      await user.click(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.reopen_button") }));

      await waitFor(() => {
        expect(updatePublicTripMock).toHaveBeenCalledWith({
          tripId: 6,
          status: PublicTripStatus.PUBLIC_TRIP_STATUS_SEARCHING_FOR_HOST,
        });
      });

      // After the query refetches with the active trip, the menu switches from
      // "Reopen" back to "Mark as closed".
      await waitFor(() => expect(listPublicTripsMock).toHaveBeenCalledTimes(2));
      await user.click(screen.getByTestId("public-trip-6-more-options"));
      expect(await screen.findByRole("menuitem", { name: t("publicTrips:trip_card.close_button") })).toBeVisible();
      expect(
        screen.queryByRole("menuitem", { name: t("publicTrips:trip_card.reopen_button") }),
      ).not.toBeInTheDocument();
    });
    it("doesn't offer to reopen a closed trip that has already started", async () => {
      const startedClosedTrip = {
        ...publicTrips[5],
        fromDate: dateOffset(-2).isoDate,
        toDate: dateOffset(5).isoDate,
        status: PublicTripStatus.PUBLIC_TRIP_STATUS_CLOSED,
      };
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: [...publicTrips.slice(0, 5), startedClosedTrip],
        nextPageToken: "",
      });

      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      await user.click(await screen.findByTestId("public-trip-6-more-options"));
      expect(await screen.findByRole("menu")).toBeVisible();
      expect(
        screen.queryByRole("menuitem", { name: t("publicTrips:trip_card.reopen_button") }),
      ).not.toBeInTheDocument();
    });
  });

  describe("offer to host", () => {
    it("shows an 'Invitation sent' link to the thread on trips the viewer has offered on, and an enabled 'Offer to host' on the rest", async () => {
      const VIEWER_HOST_REQUEST_ID = 555;
      // Trip 1: the viewer already has an offer (host request 555).
      // Trip 2: no offer (viewerHostRequestId 0).
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: [
          {
            ...activeTrip(publicTrips[0]),
            viewerHostRequestId: VIEWER_HOST_REQUEST_ID,
          },
          { ...activeTrip(publicTrips[1]), viewerHostRequestId: 0 },
        ],
        nextPageToken: "",
      });

      render(<PublicTripsSection community={community} />, { wrapper });

      // Wait for the cards to render.
      await screen.findByRole("link", {
        name: t("publicTrips:trip_card.already_invited_indicator"),
      });
      const tripAlreadyOffered = document.getElementById(publicTripAnchorId(1))!;
      // It's a link to the existing offer thread, not an offer button.
      const link = within(tripAlreadyOffered).getByRole("link", {
        name: t("publicTrips:trip_card.already_invited_indicator"),
      });
      expect(link).toHaveAttribute("href", routeToHostRequest(VIEWER_HOST_REQUEST_ID));
      expect(
        within(tripAlreadyOffered).queryByRole("button", {
          name: t("publicTrips:trip_card.offer_to_host_button"),
        }),
      ).not.toBeInTheDocument();

      // A different active trip the viewer hasn't offered on shows an enabled
      // offer button.
      const tripNotOffered = document.getElementById(publicTripAnchorId(2))!;
      expect(
        within(tripNotOffered).getByRole("button", {
          name: t("publicTrips:trip_card.offer_to_host_button"),
        }),
      ).toBeEnabled();
    });

    it("opens the offer form and submits offerToHost for the trip, then redirects to the thread", async () => {
      const HOST_REQUEST_ID = 99;
      offerToHostMock.mockResolvedValue(HOST_REQUEST_ID);
      // A single active trip owned by user 2.
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: [activeTrip(publicTrips[0])],
        nextPageToken: "",
      });

      render(<PublicTripsSection community={community} />, { wrapper });
      const user = userEvent.setup();

      // Trip 1 is owned by user 2, so the default user (1) sees the offer button.
      await screen.findAllByRole("button", {
        name: t("publicTrips:trip_card.offer_to_host_button"),
      });
      const tripCard = document.getElementById(publicTripAnchorId(1))!;
      await user.click(
        within(tripCard).getByRole("button", {
          name: t("publicTrips:trip_card.offer_to_host_button"),
        }),
      );

      const dialog = await screen.findByRole("dialog");
      // Dates are pre-filled from the trip; just supply a long enough message.
      const message = within(dialog).getByLabelText(t("publicTrips:offer_to_host_dialog.message.label"), {
        selector: "textarea",
      });
      const text = "a".repeat(publicTripOfferMinLength);
      await user.click(message);
      await user.paste(text);

      await user.click(
        within(dialog).getByRole("button", {
          name: t("publicTrips:offer_to_host_dialog.submit_button"),
        }),
      );

      await waitFor(() => {
        expect(offerToHostMock).toHaveBeenCalledWith(
          expect.objectContaining({
            tripId: 1,
            text,
          }),
        );
      });
      // Redirects to the created host request thread.
      await waitFor(() => {
        expect(mockRouter.asPath).toBe(routeToHostRequest(HOST_REQUEST_ID));
      });
    });

    it("on phones, sends the offer for the trip whose sheet is open when several trips are listed", async () => {
      offerToHostMock.mockResolvedValue(99);
      const laterDates = { fromDate: dateOffset(21).isoDate, toDate: dateOffset(28).isoDate };
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: [
          activeTrip(publicTrips[0]),
          { ...activeTrip(publicTrips[1]), ...laterDates },
          { ...activeTrip(publicTrips[4]), ...laterDates },
        ],
        nextPageToken: "",
      });
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = createMatchMedia(375);
      try {
        render(<PublicTripsSection community={community} />, { wrapper });
        const user = userEvent.setup();

        await screen.findAllByRole("button", { name: t("publicTrips:trip_card.offer_to_host_button") });
        await user.click(
          within(document.getElementById(publicTripAnchorId(5))!).getByRole("button", {
            name: t("publicTrips:trip_card.offer_to_host_button"),
          }),
        );

        const title = await screen.findByRole("heading", {
          name: t("publicTrips:offer_to_host_dialog.title", { name: publicTrips[4].user!.name }),
        });
        const sheet = title.closest<HTMLElement>(".MuiDrawer-paper")!;
        const text = "b".repeat(publicTripOfferMinLength);
        await user.click(within(sheet).getByLabelText(t("publicTrips:offer_to_host_dialog.message.label")));
        await user.paste(text);
        await user.click(
          within(sheet).getByRole("button", { name: t("publicTrips:offer_to_host_dialog.submit_button") }),
        );

        await waitFor(() => expect(offerToHostMock).toHaveBeenCalledTimes(1));
        expect(offerToHostMock).toHaveBeenCalledWith(expect.objectContaining({ tripId: 5, text }));
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it("disables the offer button on a closed or past trip", async () => {
      // Closed/past trips are normally filtered out of the list, but guard the
      // race where a trip closes/expires while its card is on screen.
      listPublicTripsMock.mockResolvedValue({
        publicTripsList: [
          {
            ...publicTrips[0],
            status: PublicTripStatus.PUBLIC_TRIP_STATUS_CLOSED,
          },
        ],
        nextPageToken: "",
      });

      render(<PublicTripsSection community={community} />, { wrapper });

      expect(
        await screen.findByRole("button", {
          name: t("publicTrips:trip_card.offer_to_host_button"),
        }),
      ).toBeDisabled();
    });
  });
});
