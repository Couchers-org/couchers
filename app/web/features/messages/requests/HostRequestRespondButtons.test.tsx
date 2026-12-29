import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { localizeDateOnly } from "i18n/datetimes";
import { HostPool } from "proto/api_pb";
import { HostRequestStatus } from "proto/messages_pb";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { getAccountInfo } from "test/serviceMockDefaults";
import { MockedService } from "test/utils";
import { timestampToZonedDateTime } from "utils/date";

import HostRequestRespondButtons from "./HostRequestRespondButtons";

const { t } = i18n;

const getAccountInfoMock = service.account.getAccountInfo as MockedService<typeof service.account.getAccountInfo>;

describe("HostRequestRespondButtons", () => {
  it("renders nothing for non-host", () => {
    const { container } = render(
      <HostRequestRespondButtons
        isHost={false}
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
      />,
      { wrapper },
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when status is not pending", () => {
    const { container } = render(
      <HostRequestRespondButtons
        isHost
        status={HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
      />,
      { wrapper },
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows Accept and Decline buttons for host with pending request", () => {
    render(
      <HostRequestRespondButtons
        isHost
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
      />,
      { wrapper },
    );
    expect(screen.getByRole("button", { name: t("global:accept") })).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: t("messages:close_request_button_text"),
      }),
    ).toBeInTheDocument();
  });

  it("calls the accept callback when Accept is clicked", async () => {
    const acceptCallback = jest.fn();
    const handleStatus = jest
      .fn()
      .mockImplementation((status) =>
        status === HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED ? acceptCallback : jest.fn(),
      );
    render(
      <HostRequestRespondButtons
        isHost
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={handleStatus}
      />,
      { wrapper },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: t("global:accept") }));
    expect(acceptCallback).toHaveBeenCalledTimes(1);
  });

  it("calls the decline callback when Decline is clicked", async () => {
    const cancelCallback = jest.fn();
    const handleStatus = jest
      .fn()
      .mockImplementation((status) =>
        status === HostRequestStatus.HOST_REQUEST_STATUS_DECLINED ? cancelCallback : jest.fn(),
      );
    render(
      <HostRequestRespondButtons
        isHost
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={handleStatus}
      />,
      { wrapper },
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: t("messages:close_request_button_text"),
      }),
    );
    expect(cancelCallback).toHaveBeenCalledTimes(1);
  });
});

describe("HostRequestRespondButtons respond deadline note", () => {
  const hoursFromNow = (hours: number) => {
    const instant = Temporal.Now.instant().add({ hours });
    return { seconds: Math.floor(instant.epochMilliseconds / 1000), nanos: 0 };
  };

  // the day before the deadline
  const respondByFor = (responseDeadline: { seconds: number; nanos: number }) =>
    localizeDateOnly(timestampToZonedDateTime(responseDeadline, undefined).toPlainDate().subtract({ days: 1 }), "en", {
      abbreviate: true,
      includeYear: "auto",
    });

  const renderPendingHostRequest = (
    responseDeadline?: { seconds: number; nanos: number },
    created?: { seconds: number; nanos: number },
  ) =>
    render(
      <HostRequestRespondButtons
        isHost
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
        name="Keanu"
        created={created}
        responseDeadline={responseDeadline}
      />,
      { wrapper },
    );

  it("asks hosts to respond by the day before their deadline", async () => {
    const responseDeadline = hoursFromNow(72);
    renderPendingHostRequest(responseDeadline);

    expect(
      await screen.findByText(
        t("messages:respond_box_deadline_description", {
          name: "Keanu",
          deadline_date: respondByFor(responseDeadline),
        }),
      ),
    ).toBeVisible();
  });

  it("falls back to the usual description once the deadline has passed", async () => {
    renderPendingHostRequest(hoursFromNow(-4));

    expect(await screen.findByText(t("messages:respond_box_description", { name: "Keanu" }))).toBeVisible();
  });

  it("falls back to the usual description when the deadline is unknown", async () => {
    renderPendingHostRequest();

    expect(await screen.findByText(t("messages:respond_box_description", { name: "Keanu" }))).toBeVisible();
  });

  it("tells hosts in the newbie pool how many days they have to respond to get seen", async () => {
    getAccountInfoMock.mockResolvedValue({ ...(await getAccountInfo()), hostPool: HostPool.HOST_POOL_NEWBIE });
    renderPendingHostRequest(hoursFromNow(72), hoursFromNow(-24));

    expect(await screen.findByText(t("messages:respond_box_new_host_tip", { count: 4 }))).toBeVisible();
  });

  it("doesn't show the new host tip to other hosts", async () => {
    getAccountInfoMock.mockResolvedValue({ ...(await getAccountInfo()), hostPool: HostPool.HOST_POOL_NORMAL });
    renderPendingHostRequest(hoursFromNow(72), hoursFromNow(-24));

    await waitFor(() => expect(getAccountInfoMock).toHaveBeenCalled());
    expect(screen.queryByText(t("messages:respond_box_new_host_tip", { count: 4 }))).not.toBeInTheDocument();
  });
});

describe("HostRequestRespondButtons — surfer confirm card", () => {
  it("renders nothing for surfer when status is not accepted", () => {
    const { container } = render(
      <HostRequestRespondButtons
        isHost={false}
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
      />,
      { wrapper },
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows confirm card with Confirm and Cancel request buttons for surfer+accepted", () => {
    const name = "Alice";
    render(
      <HostRequestRespondButtons
        isHost={false}
        status={HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
        name={name}
      />,
      { wrapper },
    );
    expect(screen.getByText(t("messages:surfer_confirm_box_title", { name }))).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: t("messages:confirm_request_button_text"),
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t("messages:cancel_request_button") })).toBeInTheDocument();
  });

  it("calls confirm callback when Confirm is clicked", async () => {
    const confirmCallback = jest.fn();
    const handleStatus = jest
      .fn()
      .mockImplementation((status) =>
        status === HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED ? confirmCallback : jest.fn(),
      );
    render(
      <HostRequestRespondButtons
        isHost={false}
        status={HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED}
        isLoading={false}
        handleStatus={handleStatus}
      />,
      { wrapper },
    );
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", {
        name: t("messages:confirm_request_button_text"),
      }),
    );
    expect(confirmCallback).toHaveBeenCalledTimes(1);
  });

  it("shows cancel confirmation dialog when Cancel request is clicked", async () => {
    render(
      <HostRequestRespondButtons
        isHost={false}
        status={HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
      />,
      { wrapper },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: t("messages:cancel_request_button") }));
    expect(screen.getByRole("dialog")).toBeVisible();
  });
});

describe("HostRequestRespondButtons — public-trip offer", () => {
  it("shows the offering host a Withdraw card, not Accept/Decline, while pending", () => {
    render(
      <HostRequestRespondButtons
        isHost
        isOffer
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
        name="Aapeli"
      />,
      { wrapper },
    );
    expect(
      screen.getByRole("button", {
        name: t("messages:withdraw_invitation_button"),
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("global:accept") })).not.toBeInTheDocument();
  });

  it("withdrawing the offer opens a confirmation dialog", async () => {
    render(
      <HostRequestRespondButtons
        isHost
        isOffer
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
        name="Aapeli"
      />,
      { wrapper },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: t("messages:withdraw_invitation_button") }));
    expect(screen.getByRole("dialog")).toBeVisible();
  });

  it("shows the traveller Accept/Decline, not Withdraw, while pending", () => {
    render(
      <HostRequestRespondButtons
        isHost={false}
        isOffer
        status={HostRequestStatus.HOST_REQUEST_STATUS_PENDING}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
        name="Luca"
      />,
      { wrapper },
    );
    expect(screen.getByRole("button", { name: t("global:accept") })).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: t("messages:close_request_button_text"),
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: t("messages:withdraw_invitation_button"),
      }),
    ).not.toBeInTheDocument();
  });

  it("shows the traveller a confirmation banner once they've accepted", () => {
    render(
      <HostRequestRespondButtons
        isHost={false}
        isOffer
        status={HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
        name="Luca"
      />,
      { wrapper },
    );
    expect(screen.getByText(t("messages:invitation_accept_confirmation", { name: "Luca" }))).toBeInTheDocument();
  });

  it.each([HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED, HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED])(
    "lets the traveller cancel their stay after accepting (status %s), behind a confirmation dialog",
    async (status) => {
      const cancelCallback = jest.fn();
      const handleStatus = jest
        .fn()
        .mockImplementation((s) => (s === HostRequestStatus.HOST_REQUEST_STATUS_DECLINED ? cancelCallback : jest.fn()));
      render(
        <HostRequestRespondButtons
          isHost={false}
          isOffer
          status={status}
          isLoading={false}
          handleStatus={handleStatus}
          name="Luca"
        />,
        { wrapper },
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: t("messages:cancel_accepted_invitation_stay_button") }));
      expect(cancelCallback).not.toHaveBeenCalled();
      await user.click(
        screen.getByRole("button", { name: t("messages:cancel_accepted_invitation_stay_dialog_confirm_button") }),
      );
      expect(cancelCallback).toHaveBeenCalledTimes(1);
    },
  );

  it("drops the Confirm button for the offering host once the stay is confirmed", () => {
    render(
      <HostRequestRespondButtons
        isHost
        isOffer
        status={HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED}
        isLoading={false}
        handleStatus={jest.fn().mockReturnValue(jest.fn())}
        name="Aapeli"
      />,
      { wrapper },
    );

    expect(screen.getByRole("button", { name: t("messages:withdraw_invitation_button") })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t("messages:confirm_request_button_text") })).not.toBeInTheDocument();
    expect(screen.getByText(t("messages:invitation_host_confirmed_box_title", { name: "Aapeli" }))).toBeInTheDocument();
    expect(screen.queryByText(t("messages:invitation_host_accepted_box_description"))).not.toBeInTheDocument();
  });
});
