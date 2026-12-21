import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Temporal } from "temporal-polyfill";
import community from "test/fixtures/community.json";
import publicTrips from "test/fixtures/publicTrips";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";

import PublicTripDialog from "./PublicTripDialog";

const { t } = i18n;

// the desktop picker can be typed into
jest.mock("@mui/x-date-pickers", () => ({
  ...jest.requireActual("@mui/x-date-pickers"),
  DatePicker: jest.requireActual("@mui/x-date-pickers").DesktopDatePicker,
}));

// 02:00 on 11 March in the browser (UTC in tests) is still 10 March in Los Angeles
const NOW = Date.parse("2026-03-11T02:00:00Z");
const LOS_ANGELES_TODAY = Temporal.PlainDate.from("2026-03-10");

// the test locale's picker is day first
async function typeDate(
  user: ReturnType<typeof userEvent.setup>,
  field: "from_date" | "to_date",
  date: Temporal.PlainDate,
) {
  await user.click(await screen.findByRole("group", { name: t(`publicTrips:create_edit_dialog.${field}.label`) }));
  await user.keyboard("{Control>}a{/Control}");
  await user.keyboard(`${String(date.day).padStart(2, "0")}${String(date.month).padStart(2, "0")}${date.year}`);
  await user.tab();
}

const pastError = t("publicTrips:create_edit_dialog.from_date.past_error");
const departurePastError = t("publicTrips:create_edit_dialog.to_date.past_error");

describe("PublicTripDialog", () => {
  beforeEach(() => {
    jest.spyOn(Date, "now").mockReturnValue(NOW);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("lets a new trip arrive today in its community's time zone, even if that's yesterday for the browser", async () => {
    render(
      <PublicTripDialog
        open
        onClose={jest.fn()}
        mode="create"
        communityId={community.communityId}
        communityName={community.name}
        communityTimezone="America/Los_Angeles"
      />,
      { wrapper },
    );
    const user = userEvent.setup();

    await typeDate(user, "from_date", LOS_ANGELES_TODAY.subtract({ days: 1 }));
    expect(await screen.findByText(pastError)).toBeVisible();

    await typeDate(user, "from_date", LOS_ANGELES_TODAY);
    await waitFor(() => expect(screen.queryByText(pastError)).not.toBeInTheDocument());
  });

  it("lets an edited trip arrive today in its own time zone, even if that's yesterday for the browser", async () => {
    render(
      <PublicTripDialog
        open
        onClose={jest.fn()}
        mode="edit"
        trip={{ ...publicTrips[0], fromDate: "2026-03-12", toDate: "2026-03-20", timezone: "America/Los_Angeles" }}
      />,
      { wrapper },
    );
    const user = userEvent.setup();

    await typeDate(user, "from_date", LOS_ANGELES_TODAY.subtract({ days: 1 }));
    expect(await screen.findByText(pastError)).toBeVisible();

    await typeDate(user, "from_date", LOS_ANGELES_TODAY);
    await waitFor(() => expect(screen.queryByText(pastError)).not.toBeInTheDocument());
  });

  it("lets a started trip be shortened to end today, but not in the past", async () => {
    render(
      <PublicTripDialog
        open
        onClose={jest.fn()}
        mode="edit"
        trip={{ ...publicTrips[0], fromDate: "2026-03-05", toDate: "2026-03-20", timezone: "America/Los_Angeles" }}
      />,
      { wrapper },
    );
    const user = userEvent.setup();

    await typeDate(user, "to_date", LOS_ANGELES_TODAY.subtract({ days: 1 }));
    expect(await screen.findByText(departurePastError)).toBeVisible();

    await typeDate(user, "to_date", LOS_ANGELES_TODAY);
    await waitFor(() => expect(screen.queryByText(departurePastError)).not.toBeInTheDocument());
  });
});
