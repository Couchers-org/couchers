import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { logEvent } from "features/analytics/eventCollector";
import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import { RpcError, StatusCode } from "grpc-web";
import { toPng } from "html-to-image";
import { YearRecapCityCardKind } from "proto/account_pb";
import { HostingStatus } from "proto/api_pb";
import { eventsRoute, routeToCommunity, routeToEditProfile, searchRoute } from "routes";
import { service } from "service";
import { emptyYearRecap, fellOffYearRecap, fullYearRecap } from "test/fixtures/yearRecap";
import { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";
import { getUser } from "test/serviceMockDefaults";
import { addDefaultUser } from "test/utils";

import { YEAR_RECAP_FLAG } from "./constants";
import YearRecapPage from "./YearRecapPage";

jest.mock("html-to-image", () => ({ toPng: jest.fn() }));
jest.mock("features/analytics/eventCollector", () => ({ logEvent: jest.fn() }));

const { t } = i18n;
const getYearRecapMock = service.account.getYearRecap as jest.MockedFunction<typeof service.account.getYearRecap>;
const getUserMock = service.user.getUser as jest.MockedFunction<typeof service.user.getUser>;
const getLanguagesMock = service.resources.getLanguages as jest.MockedFunction<typeof service.resources.getLanguages>;
const toPngMock = toPng as jest.MockedFunction<typeof toPng>;
const logEventMock = logEvent as jest.MockedFunction<typeof logEvent>;
const listInviteCodesMock = service.account.listInviteCodes as jest.MockedFunction<
  typeof service.account.listInviteCodes
>;
const updateHostingStatusMock = service.user.updateHostingStatus as jest.MockedFunction<
  typeof service.user.updateHostingStatus
>;
const createInviteCodeMock = service.account.createInviteCode as jest.MockedFunction<
  typeof service.account.createInviteCode
>;

const callingYearRecap = {
  ...fullYearRecap,
  cityCard: { ...fullYearRecap.cityCard!, kind: YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_CALLING },
};

function goToPostcard(number: number, total = 16) {
  return userEvent.click(
    screen.getByRole("button", {
      name: t("yearRecap:player.go_to_postcard_button_a11y", { postcard_number: number, total_postcards: total }),
    }),
  );
}

function renderPage(isFlagOn = true) {
  const { wrapper } = getHookWrapperWithClient({ [YEAR_RECAP_FLAG]: { defaultValue: isFlagOn } });
  render(<YearRecapPage />, { wrapper });
}

describe("YearRecapPage", () => {
  beforeEach(() => {
    addDefaultUser();
    getUserMock.mockImplementation(getUser);
    getYearRecapMock.mockResolvedValue(fullYearRecap);
    toPngMock.mockResolvedValue("data:image/png;base64,iVBORw0KGgo=");
    // the share image loads its font from the CDN; don't hit the network
    jest.spyOn(global, "fetch").mockResolvedValue(new Response(""));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("goes through the postcards with next and back", async () => {
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }))).toBeVisible();

    const [nextButton] = screen.getAllByRole("button", { name: t("yearRecap:player.next_button_a11y") });
    await user.click(nextButton);
    expect(screen.getByText(t("yearRecap:member_since.years", { count: 3 }))).toBeVisible();

    const [backButton] = screen.getAllByRole("button", { name: t("yearRecap:player.previous_button_a11y") });
    await user.click(backButton);
    expect(screen.getByText(t("yearRecap:hello.greeting", { name: "Funny" }))).toBeVisible();
  });

  it("jumps to a postcard from its step in the progress bar", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(
      await screen.findByRole("button", {
        name: t("yearRecap:player.go_to_postcard_button_a11y", { postcard_number: 5, total_postcards: 16 }),
      }),
    );

    expect(screen.getByText(t("yearRecap:route.kicker", { year: 2026 }))).toBeVisible();
  });

  it("skips postcards with nothing on them", async () => {
    const user = userEvent.setup();
    getYearRecapMock.mockResolvedValue(emptyYearRecap);
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    const [nextButton] = screen.getAllByRole("button", { name: t("yearRecap:player.next_button_a11y") });
    await user.click(nextButton);
    await user.click(nextButton);

    expect(screen.getByText(t("yearRecap:personality.names.planning_era"))).toBeVisible();
  });

  it("downloads the postcard as an image where the browser can't share files", async () => {
    const user = userEvent.setup();
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderPage();

    await user.click(await screen.findByRole("button", { name: t("yearRecap:player.share_button") }));

    await waitFor(() => expect(clickSpy).toHaveBeenCalled());
    const link = clickSpy.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(link.download).toBe(t("yearRecap:player.share_file_name", { year: 2026, postcard_number: 1 }));
    expect(link.href).toBe("data:image/png;base64,iVBORw0KGgo=");
  });

  it("uses the system share where the browser can share files", async () => {
    const user = userEvent.setup();
    const share = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { canShare: () => true, share });
    renderPage();

    await user.click(await screen.findByRole("button", { name: t("yearRecap:player.share_button") }));

    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].files[0].name).toBe(
      t("yearRecap:player.share_file_name", { year: 2026, postcard_number: 1 }),
    );
    expect(share.mock.calls[0][0].text).toBe(t("yearRecap:player.share_text", { year: 2026 }));
    Object.assign(navigator, { canShare: undefined, share: undefined });
  });

  it("opens the app's share sheet inside the app", async () => {
    const user = userEvent.setup();
    const postMessage = jest.fn();
    Object.assign(window, {
      ReactNativeWebView: {
        postMessage,
        injectedObjectJson: () => JSON.stringify({ isNativeEmbed: true, capabilities: ["shareImage"] }),
      },
    });
    renderPage();

    await user.click(await screen.findByRole("button", { name: t("yearRecap:player.share_button") }));

    await waitFor(() => expect(postMessage).toHaveBeenCalled());
    const message = JSON.parse(postMessage.mock.calls[0][0]);
    expect(message.type).toBe("REQUEST_SHARE_IMAGE");
    expect(message.data.imageBase64).toBe("iVBORw0KGgo=");
    Object.assign(window, { ReactNativeWebView: undefined });
  });

  it("copies the member's invite link when sharing the invite postcard in the app", async () => {
    const user = userEvent.setup();
    const postMessage = jest.fn();
    Object.assign(window, {
      ReactNativeWebView: {
        postMessage,
        injectedObjectJson: () => JSON.stringify({ isNativeEmbed: true, capabilities: ["shareImage"] }),
      },
    });
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    listInviteCodesMock.mockResolvedValue({
      inviteCodesList: [{ code: "abc", uses: 2, url: "https://couchers.org/join?code=abc" }],
    });
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(16);
    // the app's share sheet can't take the link, so the button doesn't promise an invite
    await user.click(screen.getByRole("button", { name: t("yearRecap:player.share_button") }));

    expect(await screen.findByText(t("yearRecap:player.invite_link_copied_message"))).toBeVisible();
    expect(writeText).toHaveBeenCalledWith("https://couchers.org/join?code=abc");
    expect(JSON.parse(postMessage.mock.calls[0][0]).type).toBe("REQUEST_SHARE_IMAGE");
    expect(logEventMock).toHaveBeenCalledWith(
      "year_recap.shared",
      expect.objectContaining({ slide: "invite", method: "app", link_copied: true }),
      undefined,
    );
    Object.assign(window, { ReactNativeWebView: undefined });
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("shares the member's invite link from the invite postcard", async () => {
    const user = userEvent.setup();
    const share = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { canShare: () => true, share });
    listInviteCodesMock.mockResolvedValue({
      inviteCodesList: [
        { code: "old", disabled: { seconds: 1, nanos: 0 }, uses: 0, url: "https://couchers.org/join?code=old" },
        { code: "abc", uses: 2, url: "https://couchers.org/join?code=abc" },
      ],
    });
    renderPage();

    await user.click(
      await screen.findByRole("button", {
        name: t("yearRecap:player.go_to_postcard_button_a11y", { postcard_number: 16, total_postcards: 16 }),
      }),
    );
    expect(screen.getByText(t("yearRecap:invite.heading"))).toBeVisible();
    expect(screen.getByText(t("yearRecap:invite.fact_hosted", { count: 23 }))).toBeVisible();
    await user.click(screen.getByRole("button", { name: t("yearRecap:player.invite_share_button") }));

    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].text).toBe(
      t("yearRecap:player.invite_share_text", { invite_url: "https://couchers.org/join?code=abc" }),
    );
    expect(createInviteCodeMock).not.toHaveBeenCalled();
    Object.assign(navigator, { canShare: undefined, share: undefined });
  });

  it("looks back with members who fell off, and ends with ways back in", async () => {
    const user = userEvent.setup();
    getYearRecapMock.mockResolvedValue(fellOffYearRecap);
    renderPage();

    await user.click(
      await screen.findByRole("button", {
        name: t("yearRecap:player.go_to_postcard_button_a11y", { postcard_number: 3, total_postcards: 10 }),
      }),
    );
    expect(
      screen.getByText(
        t("yearRecap:remember.hosted_from", {
          month: "March 2023",
          city: "Lisbon, Portugal",
          guest_country: "Brazil",
        }),
      ),
    ).toBeVisible();

    await user.click(
      screen.getByRole("button", {
        name: t("yearRecap:player.go_to_postcard_button_a11y", { postcard_number: 9, total_postcards: 10 }),
      }),
    );
    expect(screen.getByRole("link", { name: t("yearRecap:round_two.hosting_button") })).toHaveAttribute(
      "href",
      routeToEditProfile(),
    );
    expect(screen.getByRole("link", { name: t("yearRecap:round_two.search_button") })).toHaveAttribute(
      "href",
      searchRoute,
    );
    // it's for the member, not for sharing
    expect(screen.queryByRole("button", { name: t("yearRecap:player.share_button") })).not.toBeInTheDocument();
  });

  it("asks friends to come visit the member's city, with their invite link", async () => {
    const user = userEvent.setup();
    const share = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { canShare: () => true, share });
    listInviteCodesMock.mockResolvedValue({
      inviteCodesList: [{ code: "abc", uses: 2, url: "https://couchers.org/join?code=abc" }],
    });
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(10);
    expect(screen.getByText(t("yearRecap:city_card.come_visit.kicker", { place: "Berlin" }))).toBeVisible();
    await user.click(screen.getByRole("button", { name: t("yearRecap:player.invite_share_button") }));

    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(share.mock.calls[0][0].text).toBe(
      t("yearRecap:city_card.come_visit.share_text", {
        place: "Berlin",
        invite_url: "https://couchers.org/join?code=abc",
      }),
    );
    Object.assign(navigator, { canShare: undefined, share: undefined });
  });

  it("lets a member in a city that needs hosts change to Can host", async () => {
    const user = userEvent.setup();
    getYearRecapMock.mockResolvedValue(callingYearRecap);
    updateHostingStatusMock.mockResolvedValue(new Empty());
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(10);
    expect(screen.getByText(t("yearRecap:city_card.calling.heading", { place: "Berlin" }))).toBeVisible();
    // it's for the member, not for sharing
    expect(screen.queryByRole("button", { name: t("yearRecap:player.share_button") })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: t("yearRecap:city_card.calling.can_host_button") }));
    expect(updateHostingStatusMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: t("yearRecap:city_card.calling.confirm_button") }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      t("yearRecap:city_card.calling.can_host_success_message"),
    );
    expect(updateHostingStatusMock).toHaveBeenCalledWith(HostingStatus.HOSTING_STATUS_CAN_HOST);
    expect(logEventMock).toHaveBeenCalledWith(
      "year_recap.cta_tapped",
      { year: 2026, slide: "cityCard", cta: "can_host" },
      undefined,
    );
    expect(logEventMock).toHaveBeenCalledWith(
      "year_recap.cta_tapped",
      { year: 2026, slide: "cityCard", cta: "can_host_confirm" },
      undefined,
    );
  });

  it("says so when the profile change fails", async () => {
    const user = userEvent.setup();
    jest.spyOn(console, "error").mockImplementation(() => {});
    getYearRecapMock.mockResolvedValue(callingYearRecap);
    updateHostingStatusMock.mockRejectedValue(new RpcError(StatusCode.INTERNAL, "Oops", {}));
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(10);
    await user.click(screen.getByRole("button", { name: t("yearRecap:city_card.calling.can_host_button") }));
    await user.click(screen.getByRole("button", { name: t("yearRecap:city_card.calling.confirm_button") }));

    expect(await screen.findByRole("alert")).toHaveTextContent(t("yearRecap:city_card.calling.update_error_message"));
    expect(screen.getByRole("button", { name: t("yearRecap:city_card.calling.can_host_button") })).toBeVisible();
  });

  it("points the member to cities whose hosts say yes for their next year", async () => {
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(15);

    expect(screen.getByText(t("yearRecap:next_move.trips_heading", { count: 3 }))).toBeVisible();
    expect(screen.getByRole("link", { name: /Porto/ })).toHaveAttribute("href", routeToCommunity(2002, "porto"));
    expect(screen.getByRole("link", { name: t("yearRecap:next_move.search_button") })).toHaveAttribute(
      "href",
      searchRoute,
    );
    expect(screen.getByRole("link", { name: t("yearRecap:next_move.events_button") })).toHaveAttribute(
      "href",
      eventsRoute,
    );
    expect(screen.queryByRole("button", { name: t("yearRecap:player.share_button") })).not.toBeInTheDocument();
  });

  it("asks a member whose city needs hosts only once, on the city card", async () => {
    getYearRecapMock.mockResolvedValue(callingYearRecap);
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(10);
    expect(screen.getByRole("button", { name: t("yearRecap:city_card.calling.can_host_button") })).toBeVisible();
    await goToPostcard(15);

    expect(screen.getByText(t("yearRecap:next_move.trips_heading", { count: 3 }))).toBeVisible();
    expect(
      screen.queryByRole("button", { name: t("yearRecap:city_card.calling.can_host_button") }),
    ).not.toBeInTheDocument();
  });

  it("gives members with a quiet year somewhere to go next", async () => {
    getYearRecapMock.mockResolvedValue(emptyYearRecap);
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(6, 7);

    expect(screen.getByText(t("yearRecap:next_move.default_heading"))).toBeVisible();
    expect(screen.getByRole("link", { name: t("yearRecap:next_move.search_button") })).toHaveAttribute(
      "href",
      searchRoute,
    );
    expect(screen.getByRole("link", { name: t("yearRecap:next_move.events_button") })).toHaveAttribute(
      "href",
      eventsRoute,
    );
  });

  it("names languages that Couchers has its own codes for", async () => {
    getYearRecapMock.mockResolvedValue({
      ...fullYearRecap,
      people: { ...fullYearRecap.people!, languagesMetList: ["_tw", "fra"] },
    });
    getLanguagesMock.mockResolvedValue({
      languagesList: [
        { code: "_tw", name: "Taiwanese" },
        { code: "fra", name: "French" },
      ],
    });
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    await goToPostcard(8);

    expect(screen.getByText(t("yearRecap:people.kicker"))).toBeVisible();
    expect(await screen.findByText("Taiwanese")).toBeVisible();
    expect(screen.getByText("French")).toBeVisible();
  });

  it("logs the visit, each postcard once, and shares", async () => {
    const user = userEvent.setup();
    jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    logEventMock.mockClear();
    renderPage();

    await screen.findByText(t("yearRecap:hello.greeting", { name: "Funny" }));
    const [nextButton] = screen.getAllByRole("button", { name: t("yearRecap:player.next_button_a11y") });
    await user.click(nextButton);
    const [backButton] = screen.getAllByRole("button", { name: t("yearRecap:player.previous_button_a11y") });
    await user.click(backButton);
    await user.click(screen.getByRole("button", { name: t("yearRecap:player.share_button") }));

    await waitFor(() =>
      expect(logEventMock).toHaveBeenCalledWith(
        "year_recap.shared",
        { year: 2026, slide: "hello", method: "download", link_copied: false },
        undefined,
      ),
    );
    const events = logEventMock.mock.calls.map(([eventType, properties]) => [eventType, properties?.slide]);
    expect(events).toEqual([
      ["year_recap.opened", undefined],
      ["year_recap.slide_viewed", "hello"],
      ["year_recap.slide_viewed", "memberSince"],
      ["year_recap.shared", "hello"],
    ]);
  });

  it("isn't available while the flag is off", async () => {
    renderPage(false);

    expect(await screen.findByText(t("yearRecap:unavailable_message"))).toBeVisible();
    expect(getYearRecapMock).not.toHaveBeenCalled();
  });

  it("isn't available to members without a recap", async () => {
    getYearRecapMock.mockRejectedValue(new RpcError(StatusCode.NOT_FOUND, "You don't have a year in review.", {}));
    renderPage();

    expect(await screen.findByText(t("yearRecap:unavailable_message"))).toBeVisible();
    expect(getYearRecapMock).toHaveBeenCalledTimes(1);
  });
});
