import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DonationsBox from "features/donations/DonationsBox";
import mockRouter from "next-router-mock";
import { DonationFrequency } from "proto/donations_pb";
import { service } from "service";
import wrapper, { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";

const { t } = i18n;

const initiateDonationMock = service.donations.initiateDonation as jest.MockedFunction<
  typeof service.donations.initiateDonation
>;

describe("DonationsBox", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    initiateDonationMock.mockResolvedValue("https://checkout.stripe.com/c/pay/cs_test_123");
  });

  it("shows the monthly amounts by default", () => {
    render(<DonationsBox />, { wrapper });

    expect(screen.getByText("$3")).toBeVisible();
    expect(screen.getByText("$500")).toBeVisible();
    expect(screen.queryByText("$1,000")).not.toBeInTheDocument();
  });

  it("shows the success alert from the success query param", async () => {
    mockRouter.push("/donate?success=true");
    render(<DonationsBox />, { wrapper });

    expect(await screen.findByText(/Thank you for donating/)).toBeVisible();
    expect(screen.queryByText(t("donations:donations_box.alert.warning_message"))).not.toBeInTheDocument();
  });

  it("shows the cancelled alert from the cancelled query param", async () => {
    mockRouter.push("/donate?cancelled=true");
    render(<DonationsBox />, { wrapper });

    expect(await screen.findByText("The payment was cancelled.")).toBeVisible();
    expect(screen.queryByText(/Thank you for donating/)).not.toBeInTheDocument();
  });

  it("swaps in the larger amounts when yearly is selected", async () => {
    render(<DonationsBox />, { wrapper });

    await userEvent.click(screen.getByLabelText(t("donations:donations_box.yearly_button_label")));

    expect(screen.getByText("$25")).toBeVisible();
    expect(screen.getByText("$1,000")).toBeVisible();
    expect(screen.queryByText("$3")).not.toBeInTheDocument();
  });

  it("initiates a yearly donation with the selected amount", async () => {
    render(<DonationsBox />, { wrapper });

    await userEvent.click(screen.getByLabelText(t("donations:donations_box.yearly_button_label")));
    await userEvent.click(screen.getByText("$250"));
    await userEvent.click(screen.getByRole("button", { name: t("donations:donations_box.action_button_label") }));

    await waitFor(() => {
      expect(initiateDonationMock).toHaveBeenCalledWith(250, DonationFrequency.DONATION_FREQUENCY_YEARLY, undefined);
    });
  });

  it("initiates a monthly donation by default", async () => {
    render(<DonationsBox />, { wrapper });

    await userEvent.click(screen.getByRole("button", { name: t("donations:donations_box.action_button_label") }));

    await waitFor(() => {
      expect(initiateDonationMock).toHaveBeenCalledWith(10, DonationFrequency.DONATION_FREQUENCY_MONTHLY, undefined);
    });
  });

  it("takes the amounts and default from the flags", async () => {
    const { wrapper } = getHookWrapperWithClient({
      donation_amounts: { defaultValue: [7, 14, 21, 42] },
      donation_amounts_yearly: { defaultValue: [60, 120, 240] },
    });
    render(<DonationsBox />, { wrapper });

    expect(screen.getByText("$42")).toBeVisible();
    expect(screen.queryByText("$500")).not.toBeInTheDocument();

    await userEvent.click(screen.getByLabelText(t("donations:donations_box.yearly_button_label")));

    expect(screen.getByText("$240")).toBeVisible();
    expect(screen.queryByText("$1,000")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: t("donations:donations_box.action_button_label") }));

    await waitFor(() => {
      expect(initiateDonationMock).toHaveBeenCalledWith(240, DonationFrequency.DONATION_FREQUENCY_YEARLY, undefined);
    });
  });

  it("falls back to the built-in amounts when a flag is malformed", async () => {
    const { wrapper } = getHookWrapperWithClient({
      donation_amounts: { defaultValue: [1, 5, 10] },
    });
    render(<DonationsBox />, { wrapper });

    expect(screen.getByText("$3")).toBeVisible();
    expect(screen.queryByText("$1")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: t("donations:donations_box.action_button_label") }));

    await waitFor(() => {
      expect(initiateDonationMock).toHaveBeenCalledWith(10, DonationFrequency.DONATION_FREQUENCY_MONTHLY, undefined);
    });
  });

  describe("with the Patron badge enabled", () => {
    const PATRON_COLOR = "#8e5bd9";
    const getBadgesMock = service.resources.getBadges as jest.MockedFunction<typeof service.resources.getBadges>;
    const patronFlag = { show_patron_badge: { defaultValue: true } };
    const submit = () =>
      userEvent.click(screen.getByRole("button", { name: t("donations:donations_box.action_button_label") }));

    beforeEach(() => {
      getBadgesMock.mockResolvedValue({
        badgesList: [{ id: "patron", name: "Patron", description: "Gives a lot", color: PATRON_COLOR }],
      });
    });

    it("shows the yearly amounts and the Patron note by default", () => {
      const { wrapper } = getHookWrapperWithClient(patronFlag);
      render(<DonationsBox />, { wrapper });

      expect(screen.getByText("$25")).toBeVisible();
      expect(screen.getByText(t("donations:patron_note"))).toBeVisible();
      expect(screen.queryByText(t("donations:donations_recurrence_explainer"))).not.toBeInTheDocument();
    });

    it("preselects the Patron minimum for a yearly donation", async () => {
      const { wrapper } = getHookWrapperWithClient(patronFlag);
      render(<DonationsBox />, { wrapper });

      await submit();

      await waitFor(() => {
        expect(initiateDonationMock).toHaveBeenCalledWith(50, DonationFrequency.DONATION_FREQUENCY_YEARLY, undefined);
      });
    });

    it("falls back to the usual default when the yearly amounts don't include the Patron minimum", async () => {
      const { wrapper } = getHookWrapperWithClient({
        ...patronFlag,
        donation_amounts_yearly: { defaultValue: [60, 120, 240] },
      });
      render(<DonationsBox />, { wrapper });

      await submit();

      await waitFor(() => {
        expect(initiateDonationMock).toHaveBeenCalledWith(240, DonationFrequency.DONATION_FREQUENCY_YEARLY, undefined);
      });
    });

    it("keeps the usual monthly default", async () => {
      const { wrapper } = getHookWrapperWithClient(patronFlag);
      render(<DonationsBox />, { wrapper });

      await userEvent.click(screen.getByLabelText(t("donations:donations_box.monthly_button_label")));
      await submit();

      await waitFor(() => {
        expect(initiateDonationMock).toHaveBeenCalledWith(10, DonationFrequency.DONATION_FREQUENCY_MONTHLY, undefined);
      });
    });

    it("outlines a selected amount at or above the Patron minimum in the Patron colour", async () => {
      const { wrapper } = getHookWrapperWithClient(patronFlag);
      render(<DonationsBox />, { wrapper });
      await screen.findByText("Patron");

      expect(screen.getByText("$50")).toHaveStyle({ borderColor: PATRON_COLOR });

      await userEvent.click(screen.getByText("$250"));

      expect(screen.getByText("$250")).toHaveStyle({ borderColor: PATRON_COLOR });
    });

    it("keeps the usual colour for a selected amount below the Patron minimum", async () => {
      const { wrapper } = getHookWrapperWithClient(patronFlag);
      render(<DonationsBox />, { wrapper });
      await screen.findByText("Patron");

      await userEvent.click(screen.getByText("$25"));

      expect(screen.getByText("$25")).not.toHaveStyle({ borderColor: PATRON_COLOR });
    });
  });
});
