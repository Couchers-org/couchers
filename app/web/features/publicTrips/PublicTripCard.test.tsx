import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { service } from "service";
import publicTrips from "test/fixtures/publicTrips";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { getUser } from "test/serviceMockDefaults";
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
