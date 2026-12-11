import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { MockedService } from "test/utils";
import { publicTripOfferMinLength } from "utils/validation";

import OfferToHostDialog from "./OfferToHostDialog";

const { t } = i18n;

// the desktop picker can be typed into
jest.mock("@mui/x-date-pickers", () => ({
  ...jest.requireActual("@mui/x-date-pickers"),
  DatePicker: jest.requireActual("@mui/x-date-pickers").DesktopDatePicker,
}));

const offerToHostMock = service.publicTrips.offerToHost as MockedService<typeof service.publicTrips.offerToHost>;

const today = Temporal.Now.plainDateISO();
const VALID_MESSAGE = "a".repeat(publicTripOfferMinLength);

// the form starts with the trip's dates
function renderDialog(tripFromDate: Temporal.PlainDate, tripToDate: Temporal.PlainDate) {
  render(
    <OfferToHostDialog
      open
      onClose={jest.fn()}
      tripId={1}
      travelerName="Funny"
      tripDates={{ from: tripFromDate, to: tripToDate, timezone: Temporal.Now.timeZoneId() }}
    />,
    { wrapper },
  );
}

const messageField = () => screen.getByLabelText(t("publicTrips:offer_to_host_dialog.message.label"));
// types into a date field without leaving it
async function typeDate(user: ReturnType<typeof userEvent.setup>, label: string, date: Temporal.PlainDate) {
  await user.click(await screen.findByRole("group", { name: label }));
  await user.keyboard("{Control>}a{/Control}");
  await user.keyboard(`${String(date.month).padStart(2, "0")}${String(date.day).padStart(2, "0")}${date.year}`);
}

const submit = () => screen.getByRole("button", { name: t("publicTrips:offer_to_host_dialog.submit_button") });

describe("OfferToHostDialog", () => {
  it("keeps counting characters remaining as you type after leaving the field", async () => {
    renderDialog(today.add({ days: 5 }), today.add({ days: 10 }));
    const user = userEvent.setup();

    await user.type(messageField(), "a".repeat(10));
    await user.tab();
    expect(
      screen.getByText(
        t("publicTrips:offer_to_host_dialog.message.chars_remaining", { count: publicTripOfferMinLength - 10 }),
      ),
    ).toBeVisible();

    await user.type(messageField(), "a".repeat(5));
    expect(
      await screen.findByText(
        t("publicTrips:offer_to_host_dialog.message.chars_remaining", { count: publicTripOfferMinLength - 15 }),
      ),
    ).toBeVisible();
  });

  it("flags a departure that isn't after the arrival as soon as it's picked, and won't send it", async () => {
    const from = today.add({ days: 5 });
    renderDialog(from, today.add({ days: 10 }));
    const user = userEvent.setup();

    await typeDate(user, t("publicTrips:create_edit_dialog.to_date.label"), from);
    expect(await screen.findByText(t("publicTrips:create_edit_dialog.to_date.not_after_from_error"))).toBeVisible();

    await user.type(messageField(), VALID_MESSAGE);
    await user.click(submit());
    expect(offerToHostMock).not.toHaveBeenCalled();
  });

  it("starts the offer today, not in the past, on a trip that's already started", async () => {
    offerToHostMock.mockResolvedValue(10);
    const tripTo = today.add({ days: 5 });
    renderDialog(today.subtract({ days: 2 }), tripTo);
    const user = userEvent.setup();

    await user.type(messageField(), VALID_MESSAGE);
    await user.click(submit());

    expect(offerToHostMock).toHaveBeenCalledWith({ tripId: 1, fromDate: today, toDate: tripTo, text: VALID_MESSAGE });
    expect(screen.queryByText(t("publicTrips:offer_to_host_dialog.dates_out_of_range_error"))).not.toBeInTheDocument();
  });

  it("sends an offer within the trip's dates", async () => {
    offerToHostMock.mockResolvedValue(10);
    const from = today.add({ days: 5 });
    const to = today.add({ days: 10 });
    renderDialog(from, to);
    const user = userEvent.setup();

    await user.type(messageField(), VALID_MESSAGE);
    await user.click(submit());

    expect(offerToHostMock).toHaveBeenCalledWith({ tripId: 1, fromDate: from, toDate: to, text: VALID_MESSAGE });
  });
});
