import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import { localizeDateOnly } from "i18n/datetimes";
import mockRouter from "next-router-mock";
import { User } from "proto/api_pb";
import { AttendanceState, DayOfWeek, Event } from "proto/events_pb";
import { eventBaseRoute } from "routes";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import comments from "test/fixtures/comments.json";
import events from "test/fixtures/events.json";
import users from "test/fixtures/users.json";
import hookWrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { getEventAttendees, getEventOrganizers, getLiteUsers, getThread, getUser } from "test/serviceMockDefaults";
import { addDefaultUser, assertErrorAlert, mockConsoleError } from "test/utils";

import EventPage from "./EventPage";

const { t } = i18n;

jest.mock("components/MarkdownInput");

const [firstEvent, secondEvent] = events;

const getEventMock = service.events.getEvent as jest.MockedFunction<typeof service.events.getEvent>;
const listEventOrganizersMock = service.events.listEventOrganizers as jest.MockedFunction<
  typeof service.events.listEventOrganizers
>;
const listEventAttendeesMock = service.events.listEventAttendees as jest.MockedFunction<
  typeof service.events.listEventAttendees
>;
const getUserMock = service.user.getUser as jest.MockedFunction<typeof service.user.getUser>;
const getThreadMock = service.threads.getThread as jest.MockedFunction<typeof service.threads.getThread>;
const updateEventMock = service.events.updateEvent as jest.MockedFunction<typeof service.events.updateEvent>;
const setEventAttendanceMock = service.events.setEventAttendance as jest.MockedFunction<
  typeof service.events.setEventAttendance
>;
jest.mock("features/userQueries/useCurrentUser");
const useCurrentUserMock = useCurrentUser as jest.MockedFunction<typeof useCurrentUser>;

const getLiteUsersMock = service.user.getLiteUsers as jest.MockedFunction<typeof service.user.getLiteUsers>;

const reportContentMock = service.reporting.reportContent as jest.MockedFunction<
  typeof service.reporting.reportContent
>;

// Weekly on Tuesdays, like the first occurrence on 29 June 2021
const weeklyRecurrence = {
  weekly: { dayOfWeek: DayOfWeek.DAY_OF_WEEK_TUESDAY, weeklyInterval: 1 },
  endsOnDate: "2021-12-29",
};
const recurringEvent: Event.AsObject = { ...firstEvent, recurrence: weeklyRecurrence };

function renderEventPage(
  id = 1,
  slug = "weekly-meetup",
  { commentId, query: extraQuery }: { commentId?: number; query?: string } = {},
) {
  const query = extraQuery ?? (commentId === undefined ? "" : `?comment=${commentId}`);
  mockRouter.setCurrentUrl(`${eventBaseRoute}/${id}/${slug}${query}`);
  render(<EventPage eventId={id} eventSlug={slug} />, { wrapper: hookWrapper });
}

describe("Event page", () => {
  beforeEach(() => {
    addDefaultUser(1); // Set up auth state with userId 1
    getEventMock.mockResolvedValue(firstEvent);
    listEventAttendeesMock.mockImplementation(getEventAttendees);
    listEventOrganizersMock.mockImplementation(getEventOrganizers);
    getUserMock.mockImplementation(getUser);
    getLiteUsersMock.mockImplementation(getLiteUsers);
    getThreadMock.mockImplementation(getThread);
    useCurrentUserMock.mockReturnValue({
      data: users[0] as User.AsObject,
      isError: false,
      isFetching: false,
      isLoading: false,
      error: "",
    });
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2021-06-01 00:00"));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("renders an event successfully", async () => {
    renderEventPage();

    expect(await screen.findByRole("heading", { name: firstEvent.title })).toBeVisible();
    expect(await screen.findByText(firstEvent.location!.address)).toBeVisible();
    expect(
      await screen.findByText("Tuesday, 29 June, 4:37 – 5:37 am", {
        normalizer: (x) => x, // Match non-breaking spaces and en dashes exactly
      }),
    ).toBeVisible();
    // Event image

    const eventImage = await screen.findByTestId("event-cover-photo");
    expect(eventImage).toBeVisible();

    const attendanceMenuButton = screen.getByRole("button", {
      name: t("communities:going_to_event"),
    });
    expect(attendanceMenuButton).toBeVisible();

    // Event details
    expect(
      screen.getByRole("heading", {
        name: t("communities:details_subheading_colon"),
      }),
    ).toBeVisible();
    expect(screen.getByText("Be there")).toBeVisible();
    expect(screen.getByText("or be square!")).toBeVisible();

    // Basic checks that the organizers and attendees sections are rendered
    expect(screen.getByRole("heading", { name: t("communities:organizers") })).toBeVisible();
    expect(screen.getByRole("heading", { name: t("communities:attendees") })).toBeVisible();

    // Basic checks that the discussion has been rendered
    expect(screen.getByRole("heading", { name: t("communities:event_discussion") })).toBeVisible();
    expect(screen.getByLabelText(t("communities:write_comment_a11y_label"))).toBeVisible();
  });

  it("renders an event with a different start and end day correctly", async () => {
    getEventMock.mockResolvedValue(secondEvent);
    renderEventPage(secondEvent.eventId, secondEvent.slug);

    expect(
      await screen.findByText("Tuesday, 29 June at 11:00 pm – Wednesday, 30 June at 4:00 am", {
        normalizer: (x) => x, // Match non-breaking spaces and en dashes exactly
      }),
    ).toBeVisible();
  });

  it("scrolls to the comments when opened from a comment notification", async () => {
    const scrollIntoView = Element.prototype.scrollIntoView as jest.Mock;
    scrollIntoView.mockClear();
    renderEventPage(1, "weekly-meetup", { commentId: 5 });

    const heading = await screen.findByRole("heading", { name: t("communities:event_discussion") });

    // the discussion section holds the heading row
    await waitFor(() => expect(scrollIntoView.mock.contexts).toContain(heading.parentElement?.parentElement));
  });

  it("scrolls to and highlights the linked comment", async () => {
    const scrollIntoView = Element.prototype.scrollIntoView as jest.Mock;
    scrollIntoView.mockClear();
    getThreadMock.mockImplementation(async (threadId) =>
      threadId === firstEvent.thread!.threadId
        ? { nextPageToken: "", repliesList: comments.slice(0, 2) }
        : getThread(threadId),
    );
    renderEventPage(1, "weekly-meetup", { commentId: comments[1].threadId });

    const linkedComment = (await screen.findByText(comments[1].content)).closest("[data-testid='comment']");

    await waitFor(() => expect(scrollIntoView.mock.contexts).toContain(linkedComment));
    expect(linkedComment).toHaveStyle({ outline: "2px solid var(--mui-palette-primary-main)" });
  });

  it("doesn't scroll to the comments when opened normally", async () => {
    const scrollIntoView = Element.prototype.scrollIntoView as jest.Mock;
    scrollIntoView.mockClear();
    renderEventPage();

    const heading = await screen.findByRole("heading", { name: t("communities:event_discussion") });

    expect(scrollIntoView.mock.contexts).not.toContain(heading.parentElement);
  });

  it("goes back to the previous page when the back button is clicked", async () => {
    mockRouter.back = jest.fn();
    // Mock window.history.length to simulate having history
    Object.defineProperty(window, "history", {
      value: { length: 2 },
      writable: true,
    });

    renderEventPage();
    await screen.findByRole("heading", { name: events[0].title });

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    await user.click(screen.getByRole("button", { name: t("communities:previous_page") }));

    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
  });

  it("navigates to events page when back button is clicked with no history", async () => {
    mockRouter.push = jest.fn();
    // Mock window.history.length to simulate no history
    Object.defineProperty(window, "history", {
      value: { length: 1 },
      writable: true,
    });

    renderEventPage();
    await screen.findByRole("heading", { name: events[0].title });

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    await user.click(screen.getByRole("button", { name: t("communities:previous_page") }));

    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/events"));
  });

  it("shows the 'add to calendar' item for a non-cancelled event", async () => {
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(
      await screen.findByRole("menuitem", {
        name: t("communities:add_to_calendar"),
      }),
    ).toBeVisible();
  });

  it("hides the 'add to calendar' item for cancelled events", async () => {
    getEventMock.mockResolvedValue({ ...firstEvent, isCancelled: true });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(
      screen.queryByRole("menuitem", {
        name: t("communities:add_to_calendar"),
      }),
    ).not.toBeInTheDocument();
  });

  it("downloads a calendar file with the event's filename when 'add to calendar' is clicked", async () => {
    const mockBlob = new Blob(["BEGIN:VCALENDAR"]);
    global.fetch = jest.fn().mockResolvedValue({ ok: true, blob: jest.fn().mockResolvedValue(mockBlob) });
    jest.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-url");
    URL.revokeObjectURL = jest.fn();

    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(this.href).toBe("blob:mock-url");
      expect(this.download).toBe(`${firstEvent.slug}.ics`);
    });

    await user.click(
      await screen.findByRole("menuitem", {
        name: t("communities:add_to_calendar"),
      }),
    );

    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining(`/events/${firstEvent.eventId}/calendar`), {
      credentials: "include",
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  describe("in the native app", () => {
    const postMessage = jest.fn();

    function mockNativeApp(capabilities: string[]) {
      window.ReactNativeWebView = {
        injectedObjectJson: () => JSON.stringify({ isNativeEmbed: true, capabilities }),
        postMessage,
      };
    }

    afterEach(() => {
      delete window.ReactNativeWebView;
    });

    it("hides the 'add to calendar' item when the app can't add to calendar", async () => {
      mockNativeApp([]);
      renderEventPage();

      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await user.click(await screen.findByTestId("event-page-more-options"));

      expect(
        screen.queryByRole("menuitem", {
          name: t("communities:add_to_calendar"),
        }),
      ).not.toBeInTheDocument();
    });

    it("asks the app to add the event to the calendar", async () => {
      mockNativeApp(["addToCalendar"]);
      renderEventPage();

      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await user.click(await screen.findByTestId("event-page-more-options"));
      await user.click(
        await screen.findByRole("menuitem", {
          name: t("communities:add_to_calendar"),
        }),
      );

      expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
        type: "REQUEST_ADD_TO_CALENDAR",
        data: {
          title: firstEvent.title,
          startDate: "2021-06-29T02:37:00Z",
          endDate: "2021-06-29T03:37:00Z",
          timeZone: firstEvent.timezone,
          location: firstEvent.location.address,
          url: `${window.location.origin}/event/1/weekly-meetup`,
          notes: `Be there or be square!\n\n${window.location.origin}/event/1/weekly-meetup`,
        },
      });
    });
  });

  it("shows the 'edit event' button if the user has edit permission", async () => {
    getEventMock.mockResolvedValue({ ...firstEvent, canEdit: true });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(
      await screen.findByRole("menuitem", {
        name: t("communities:edit_event"),
      }),
    ).toBeVisible();
  });

  it("does not show the 'edit event' button if the user does not have edit permission", async () => {
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(screen.queryByRole("menuitem", { name: t("communities:edit_event") })).not.toBeInTheDocument();
  });

  it("shows the recurrence of a recurring event", async () => {
    getEventMock.mockResolvedValue(recurringEvent);
    renderEventPage();

    expect(
      await screen.findByText(
        t("communities:event_recurrence.repeats_weekly", {
          weekday: "Tuesday",
          date: localizeDateOnly(Temporal.PlainDate.from("2021-12-29"), "en"),
        }),
      ),
    ).toBeVisible();
  });

  it("shows the biweekly recurrence of a recurring event", async () => {
    getEventMock.mockResolvedValue({
      ...firstEvent,
      recurrence: { ...weeklyRecurrence, weekly: { ...weeklyRecurrence.weekly, weeklyInterval: 2 } },
    });
    renderEventPage();

    expect(
      await screen.findByText(
        t("communities:event_recurrence.repeats_biweekly", {
          weekday: "Tuesday",
          date: localizeDateOnly(Temporal.PlainDate.from("2021-12-29"), "en"),
        }),
      ),
    ).toBeVisible();
  });

  it("does not show a recurrence for a non-recurring event", async () => {
    renderEventPage();

    expect(await screen.findByRole("heading", { name: firstEvent.title })).toBeVisible();
    expect(screen.queryByText(/Repeats every/)).not.toBeInTheDocument();
  });

  it("stops the recurrence of a recurring event", async () => {
    getEventMock.mockResolvedValue({ ...recurringEvent, canEdit: true });
    updateEventMock.mockResolvedValue({ ...firstEvent, canEdit: true });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));
    await user.click(await screen.findByRole("menuitem", { name: t("communities:stop_recurrence") }));
    await user.click(
      await screen.findByRole("button", { name: t("communities:stop_recurrence_dialog.confirm_button") }),
    );

    await waitFor(() => expect(updateEventMock).toHaveBeenCalledTimes(1));
    expect(updateEventMock).toHaveBeenCalledWith({ eventId: 1, stopRecurrence: true, shouldNotify: false });
    await waitFor(() => expect(screen.queryByText(/Repeats every/)).not.toBeInTheDocument());
  });

  it("does not show the 'stop recurrence' item to non-organizers", async () => {
    getEventMock.mockResolvedValue(recurringEvent);
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(await screen.findByRole("menuitem", { name: t("communities:copy_link") })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: t("communities:stop_recurrence") })).not.toBeInTheDocument();
  });

  it("does not show the 'stop recurrence' item for non-recurring events", async () => {
    getEventMock.mockResolvedValue({ ...firstEvent, canEdit: true });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(await screen.findByRole("menuitem", { name: t("communities:edit_event") })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: t("communities:stop_recurrence") })).not.toBeInTheDocument();
  });

  it("shows the 'duplicate event' button only for the event creator", async () => {
    // Current user is user 1 (from users[0])
    getEventMock.mockResolvedValue({ ...firstEvent, creatorUserId: 1 });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(
      await screen.findByRole("menuitem", {
        name: t("communities:duplicate_event"),
      }),
    ).toBeVisible();
  });

  it("does not show the 'duplicate event' button if user is not the creator", async () => {
    // Current user is user 1, but event is created by user 2
    getEventMock.mockResolvedValue({ ...firstEvent, creatorUserId: 2 });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(
      screen.queryByRole("menuitem", {
        name: t("communities:duplicate_event"),
      }),
    ).not.toBeInTheDocument();
  });

  it("hides the 'duplicate event' item for cancelled events", async () => {
    getEventMock.mockResolvedValue({
      ...firstEvent,
      creatorUserId: 1,
      isCancelled: true,
    });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(
      screen.queryByRole("menuitem", {
        name: t("communities:duplicate_event"),
      }),
    ).not.toBeInTheDocument();
  });

  it("allows duplicating past events", async () => {
    const pastEvent = {
      ...firstEvent,
      creatorUserId: 1,
      endTime: { seconds: 1500000000, nanos: 0 }, // Past date
    };
    getEventMock.mockResolvedValue(pastEvent);
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    expect(
      await screen.findByRole("menuitem", {
        name: t("communities:duplicate_event"),
      }),
    ).toBeVisible();
  });

  it("navigates to create event page with duplicate query param when clicked", async () => {
    mockRouter.push = jest.fn();
    getEventMock.mockResolvedValue({ ...firstEvent, creatorUserId: 1 });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    await user.click(
      await screen.findByRole("menuitem", {
        name: t("communities:duplicate_event"),
      }),
    );

    await waitFor(() =>
      expect(mockRouter.push).toHaveBeenCalledWith(`/event/new?duplicateEventId=${firstEvent.eventId}`),
    );
  });

  it("has proper accessibility attributes", async () => {
    getEventMock.mockResolvedValue({ ...firstEvent, creatorUserId: 1 });
    renderEventPage();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(await screen.findByTestId("event-page-more-options"));

    const duplicateItem = await screen.findByRole("menuitem", {
      name: t("communities:duplicate_event"),
    });
    expect(duplicateItem).toBeVisible();
    expect(duplicateItem).not.toHaveAttribute("aria-disabled", "true");
  });

  it("shows the not found page if the user tries to find an event with an invalid ID in the URL", async () => {
    renderEventPage(0, "event");
    expect(await screen.findByRole("img", { name: "404 Error: Resource Not Found" })).toBeVisible();
  });

  it("shows an error alert if the event failed to load", async () => {
    mockConsoleError();
    const errorMessage = "Error fetching event";
    getEventMock.mockRejectedValue(new Error(errorMessage));

    renderEventPage();

    await assertErrorAlert(errorMessage);
  });

  describe("when the report button is clicked", () => {
    it("submits a report for the event itself", async () => {
      reportContentMock.mockResolvedValue(new Empty());
      getEventMock.mockResolvedValue({ ...firstEvent, creatorUserId: 2 });
      renderEventPage();

      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await user.click(
        await screen.findByRole("button", {
          name: t("communities:report_event_button_a11y"),
        }),
      );

      const reason = t("global:report.flag.reason.spam");
      await user.selectOptions(await screen.findByLabelText(t("global:report.flag.reason_label")), reason);
      await user.click(screen.getByRole("button", { name: t("global:submit") }));

      await waitFor(() => {
        expect(reportContentMock).toHaveBeenCalledWith({
          authorUser: 2,
          contentRef: `event/${firstEvent.eventId}`,
          description: "",
          reason,
        });
      });
    });
  });

  describe("when the event attendance button is clicked", () => {
    it("updates the current user's attendance state", async () => {
      setEventAttendanceMock.mockResolvedValue({
        ...firstEvent,
        attendanceState: AttendanceState.ATTENDANCE_STATE_NOT_GOING,
      });
      listEventAttendeesMock.mockImplementation(async () => {
        return { ...getEventAttendees(), attendeeUserIdsList: [4] };
      });
      renderEventPage();

      const attendanceMenuButton = await screen.findByRole("button", {
        name: t("communities:going_to_event"),
      });

      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      await user.click(attendanceMenuButton);
      const leaveEventOption = await screen.findByRole("menuitem", {
        name: t("communities:not_going_to_event"),
      });
      await user.click(leaveEventOption);
      expect(
        await screen.findByRole("button", {
          name: t("communities:join_event"),
        }),
      ).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Funny Cat current User" })).not.toBeInTheDocument();
      expect(setEventAttendanceMock).toHaveBeenCalledTimes(1);
      expect(setEventAttendanceMock).toHaveBeenCalledWith({
        attendanceState: 0,
        eventId: 1,
      });
      // Check that the update doesn't cause the event to be refetched since we should be
      // using the updated event from mutation
      expect(getEventMock).toHaveBeenCalledTimes(1);
    });

    it("shows an error alert if the attendance state update failed", async () => {
      mockConsoleError();
      const errorMessage = "Error updating attendance state";
      setEventAttendanceMock.mockRejectedValue(new Error(errorMessage));
      renderEventPage();

      const attendanceMenuButton = await screen.findByRole("button", {
        name: t("communities:going_to_event"),
      });

      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

      //@TODO this should be awaited but doesn't work. Try again after more package upgrades
      user.click(attendanceMenuButton);
      const leaveEventOption = await screen.findByRole("menuitem", {
        name: t("communities:not_going_to_event"),
      });
      user.click(leaveEventOption);

      await assertErrorAlert(errorMessage);
    });
  });

  it("offers the merch shop once right after creating the event, then drops the flag from the URL", async () => {
    renderEventPage(1, "weekly-meetup", { query: "?created=true" });

    const shopLink = await screen.findByRole("link", { name: t("communities:event_created_merch_note.shop_button") });
    expect(shopLink).toHaveAttribute("href", "https://shop.couchershq.org?utm_source=event_created");
    await waitFor(() => expect(mockRouter.query.created).toBeUndefined());
  });
});
