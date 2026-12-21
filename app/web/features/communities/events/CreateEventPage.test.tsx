import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mockRouter from "next-router-mock";
import { routeToNewEvent } from "routes";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import events from "test/fixtures/events.json";
import wrapper, { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";
import { server } from "test/restMock";
import { MockedService } from "test/utils";

import CreateEventPage from "./CreateEventPage";

const { t } = i18n;

jest.mock("components/MarkdownInput");

jest.mock("@mui/x-date-pickers", () => {
  return {
    ...jest.requireActual("@mui/x-date-pickers"),
    DatePicker: jest.requireActual("@mui/x-date-pickers").DesktopDatePicker,
    TimePicker: jest.requireActual("@mui/x-date-pickers").DesktopTimePicker,
  };
});

const createEventMock = service.events.createEvent as jest.MockedFunction<typeof service.events.createEvent>;

const getAccountInfoMock = service.account.getAccountInfo as MockedService<typeof service.account.getAccountInfo>;

const accountInfo = {
  username: "tester",
  email: "email@couchers.org",
  profileComplete: true,
  displayPhone: "+46 ** *** 06 05",
  phoneVerified: true,
  timezone: "Australia/Broken_Hill",
  hasStrongVerification: false,
  birthdateVerificationStatus: 1,
  genderVerificationStatus: 3,
  doNotEmail: false,
  hasDonated: false,
  isSuperuser: false,
  uiLanguagePreference: "",
  profilePublicVisibility: 1,
  isVolunteer: false,
  myHomeComplete: false,
  shouldShowDonationBanner: false,
  hasOptedInToBetaFeatures: false,
  hostPool: 1,
  hasNewbieHostingHistory: false,
};

describe("Create event page", () => {
  beforeAll(() => {
    server.listen();
  });

  afterAll(() => {
    server.close();
  });

  beforeEach(() => {
    createEventMock.mockResolvedValue(events[0]);
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2021-08-01 00:00"));
    getAccountInfoMock.mockResolvedValue(accountInfo);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("creates on event with no route state correctly", async () => {
    renderPageWithState();

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    const titleInput = (await screen.findByLabelText(t("communities:event_title_label"))) as HTMLInputElement;

    await user.type(titleInput, "Test event");

    expect(titleInput).toHaveValue("Test event");
    // Recurrence is behind a feature flag
    expect(screen.queryByLabelText(t("communities:event_recurrence.label"))).not.toBeInTheDocument();

    const startDateGroup = await screen.findByRole("group", {
      name: t("communities:start_date"),
    });

    await user.click(startDateGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("01082021");

    expect(startDateGroup).toHaveTextContent("01/08/2021");

    const startTimeGroup = await screen.findByRole("group", {
      name: t("communities:start_time"),
    });

    await user.click(startTimeGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("01:00 AM");

    expect(startTimeGroup).toHaveTextContent("01:00 am");

    const endDateGroup = await screen.findByRole("group", {
      name: t("communities:end_date"),
    });

    await user.click(endDateGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("01082021");

    expect(endDateGroup).toHaveTextContent("01/08/2021");

    const endTimeGroup = await screen.findByRole("group", {
      name: t("communities:end_time"),
    });

    await user.click(endTimeGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("02:00 AM");

    expect(endTimeGroup).toHaveTextContent("02:00 am");

    const locationInput = screen.getByLabelText(t("communities:location")) as HTMLInputElement;

    await user.type(locationInput, "tes{enter}");

    expect(locationInput).toHaveValue("tes");

    await user.click(await screen.findByText("test city, test county, test country"));

    await user.type(screen.getByLabelText(t("communities:event_details")), "sick social!");

    expect(screen.getByLabelText(t("communities:event_details"))).toHaveValue("sick social!");

    await act(async () => user.click(screen.getByRole("button", { name: t("global:create") })));

    expect(createEventMock).toHaveBeenCalledTimes(1);

    expect(createEventMock).toHaveBeenCalledWith({
      lat: 2,
      lng: 1,
      address: "test city, test county, test country",
      title: "Test event",
      content: "sick social!",
      photoKey: undefined,
      startTime: Temporal.PlainDateTime.from("2021-08-01T01:00"),
      endTime: Temporal.PlainDateTime.from("2021-08-01T02:00"),
    });
    // the event page uses "created" to show the organizer a one-off note
    await waitFor(() => expect(mockRouter.asPath).toBe(`/event/${events[0].eventId}/${events[0].slug}?created=true`));
  });

  it("creates on event with route state correctly", async () => {
    renderPageWithState({ communityId: 99 });

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    const titleInput = (await screen.findByLabelText(t("communities:event_title_label"))) as HTMLInputElement;

    await user.type(titleInput, "Test event");

    expect(titleInput).toHaveValue("Test event");

    const startDateGroup = await screen.findByRole("group", {
      name: t("communities:start_date"),
    });

    await user.click(startDateGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("01082021");

    expect(startDateGroup).toHaveTextContent("01/08/2021");

    const startTimeGroup = await screen.findByRole("group", {
      name: t("communities:start_time"),
    });

    await user.click(startTimeGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("01:00 AM");

    expect(startTimeGroup).toHaveTextContent("01:00 am");

    const endDateGroup = await screen.findByRole("group", {
      name: t("communities:end_date"),
    });

    await user.click(endDateGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("01082021");

    expect(endDateGroup).toHaveTextContent("01/08/2021");

    const endTimeGroup = await screen.findByRole("group", {
      name: t("communities:end_time"),
    });

    await user.click(endTimeGroup);
    await user.keyboard("{Control>}a{/Control}");
    await user.keyboard("02:00 AM");

    expect(endTimeGroup).toHaveTextContent("02:00 am");

    const locationInput = screen.getByLabelText(t("communities:location")) as HTMLInputElement;

    await user.type(locationInput, "tes{enter}");

    expect(locationInput).toHaveValue("tes");

    await user.click(await screen.findByText("test city, test county, test country"));

    await user.type(screen.getByLabelText(t("communities:event_details")), "sick social!");

    expect(screen.getByLabelText(t("communities:event_details"))).toHaveValue("sick social!");

    await act(async () => user.click(screen.getByRole("button", { name: t("global:create") })));

    expect(createEventMock).toHaveBeenCalledTimes(1);

    expect(createEventMock).toHaveBeenCalledWith({
      lat: 2,
      lng: 1,
      address: "test city, test county, test country",
      title: "Test event",
      content: "sick social!",
      photoKey: undefined,
      startTime: Temporal.PlainDateTime.from("2021-08-01T01:00"),
      endTime: Temporal.PlainDateTime.from("2021-08-01T02:00"),
      parentCommunityId: 99,
    });
  });

  it("creates a recurring event", async () => {
    renderPageWithState(undefined, { recurring_event_creation_enabled: { defaultValue: true } });

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    await user.type(await screen.findByLabelText(t("communities:event_title_label")), "Test event");

    const dateTimes: [string, string, string][] = [
      ["communities:start_date", "01082021", "01/08/2021"],
      ["communities:start_time", "01:00 AM", "01:00 am"],
      ["communities:end_date", "01082021", "01/08/2021"],
      ["communities:end_time", "02:00 AM", "02:00 am"],
    ];
    for (const [label, keys, text] of dateTimes) {
      const group = await screen.findByRole("group", { name: t(label) });
      await user.click(group);
      await user.keyboard("{Control>}a{/Control}");
      await user.keyboard(keys);
      expect(group).toHaveTextContent(text);
    }

    const recurrenceSelect = screen.getByLabelText(t("communities:event_recurrence.label"));
    expect(recurrenceSelect).toHaveValue("none");
    await user.selectOptions(recurrenceSelect, "weekly");

    await user.type(screen.getByLabelText(t("communities:location")), "tes{enter}");
    await user.click(await screen.findByText("test city, test county, test country"));
    await user.type(screen.getByLabelText(t("communities:event_details")), "sick social!");

    await act(async () => user.click(screen.getByRole("button", { name: t("global:create") })));

    expect(createEventMock).toHaveBeenCalledTimes(1);
    expect(createEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        startTime: Temporal.PlainDateTime.from("2021-08-01T01:00"),
        recurrence: { weeklyInterval: 1, endsOnDate: Temporal.PlainDate.from("2022-02-01") },
      }),
    );
  });

  it("shows a profile incomplete dialog if the profile is not complete", async () => {
    getAccountInfoMock.mockResolvedValue({
      username: "tester",
      email: "email@couchers.org",
      profileComplete: false,
      displayPhone: "+46 ** *** 06 05",
      phoneVerified: true,
      timezone: "Australia/Broken_Hill",
      hasStrongVerification: false,
      birthdateVerificationStatus: 1,
      genderVerificationStatus: 3,
      doNotEmail: false,
      hasDonated: false,
      isSuperuser: false,
      uiLanguagePreference: "",
      profilePublicVisibility: 1,
      isVolunteer: false,
      myHomeComplete: false,
      shouldShowDonationBanner: false,
      hasOptedInToBetaFeatures: false,
      hostPool: 1,
      hasNewbieHostingHistory: false,
    });

    render(<CreateEventPage />, { wrapper });

    await waitFor(() => {
      expect(screen.getByText(t("profile:complete_profile_dialog.title"))).toBeInTheDocument();
    });
  });
});

function renderPageWithState(
  state?: { communityId: number },
  features?: Parameters<typeof getHookWrapperWithClient>[0],
) {
  mockRouter.setCurrentUrl(routeToNewEvent(state?.communityId));
  const { wrapper } = getHookWrapperWithClient(features);
  render(<CreateEventPage />, { wrapper });
}
