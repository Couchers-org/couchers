import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DonationsBox from "features/donations/DonationsBox";
import { DonationFrequency } from "proto/donations_pb";
import { service } from "service";
import wrapper, { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";

const { t } = i18n;

const initiateDonationMock = service.donations.initiateDonation as jest.MockedFunction<
  typeof service.donations.initiateDonation
>;

const getSubmitButton = () => screen.getByRole("button", { name: /^Donate/ });
const getOtherInput = () => screen.getByLabelText(t("donations:donations_box.other_amount_label"));
const selectFrequency = (frequency: "monthly" | "yearly" | "one_time") =>
  userEvent.click(screen.getByLabelText(t(`donations:donations_box.${frequency}_button_label`)));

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
    await userEvent.click(getSubmitButton());

    await waitFor(() => {
      expect(initiateDonationMock).toHaveBeenCalledWith(250, DonationFrequency.DONATION_FREQUENCY_YEARLY, undefined);
    });
  });

  it("initiates a monthly donation by default", async () => {
    render(<DonationsBox />, { wrapper });

    await userEvent.click(getSubmitButton());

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

    await userEvent.click(getSubmitButton());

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

    await userEvent.click(getSubmitButton());

    await waitFor(() => {
      expect(initiateDonationMock).toHaveBeenCalledWith(10, DonationFrequency.DONATION_FREQUENCY_MONTHLY, undefined);
    });
  });

  it("states the currency above the amounts", () => {
    render(<DonationsBox />, { wrapper });

    expect(screen.getByText(t("donations:donations_box.currency_notice"))).toBeVisible();
  });

  it("shows the amount and frequency on the submit button", async () => {
    render(<DonationsBox />, { wrapper });
    expect(getSubmitButton()).toHaveTextContent(/^Donate US\$10 per month$/);

    await userEvent.click(screen.getByText("$50"));
    expect(getSubmitButton()).toHaveTextContent(/^Donate US\$50 per month$/);

    await selectFrequency("yearly");
    expect(getSubmitButton()).toHaveTextContent(/^Donate US\$100 per year$/);

    await selectFrequency("one_time");
    expect(getSubmitButton()).toHaveTextContent(/^Donate US\$10$/);
  });

  describe("other amount", () => {
    it("starts out empty", () => {
      render(<DonationsBox />, { wrapper });

      expect(getOtherInput()).toHaveValue(null);
      expect(getOtherInput()).toHaveAttribute("placeholder", t("donations:donations_box.other_amount_label"));
    });

    it("donates the typed amount", async () => {
      render(<DonationsBox />, { wrapper });

      await userEvent.type(getOtherInput(), "40");
      expect(getSubmitButton()).toHaveTextContent(/^Donate US\$40 per month$/);
      await userEvent.click(getSubmitButton());

      await waitFor(() => {
        expect(initiateDonationMock).toHaveBeenCalledWith(40, DonationFrequency.DONATION_FREQUENCY_MONTHLY, undefined);
      });
    });

    it("asks for an amount when submitted empty", async () => {
      render(<DonationsBox />, { wrapper });

      await userEvent.click(getOtherInput());
      expect(getSubmitButton()).toHaveTextContent(/^Donate$/);
      await userEvent.click(getSubmitButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(t("donations:donations_box.amount_required_error"));
      expect(getOtherInput()).toHaveFocus();
      expect(initiateDonationMock).not.toHaveBeenCalled();

      await userEvent.type(getOtherInput(), "1");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it.each([
      ["2.5", t("donations:donations_box.amount_validation_error")],
      ["1", t("donations:donations_box.amount_minimum_error", { min_amount_with_currency: "US$2" })],
    ])("rejects %s", async (text, message) => {
      render(<DonationsBox />, { wrapper });

      await userEvent.type(getOtherInput(), text);
      expect(getSubmitButton()).toHaveTextContent(/^Donate$/);
      await userEvent.click(getSubmitButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(initiateDonationMock).not.toHaveBeenCalled();
    });

    it("keeps the chosen amount when tabbing through", async () => {
      render(<DonationsBox />, { wrapper });

      await userEvent.click(screen.getByText("$500"));
      await userEvent.tab();

      expect(getOtherInput()).toHaveFocus();
      expect(getSubmitButton()).toHaveTextContent(/^Donate US\$500 per month$/);
    });

    it.each([
      ["an amount is picked", () => userEvent.click(screen.getByText("$50")), "Donate US$50 per month"],
      ["the frequency changes", () => selectFrequency("yearly"), "Donate US$100 per year"],
    ])("clears the typed amount and error when %s", async (_, action, buttonText) => {
      render(<DonationsBox />, { wrapper });
      await userEvent.type(getOtherInput(), "1");
      await userEvent.click(getSubmitButton());
      await screen.findByRole("alert");

      await action();

      expect(getOtherInput()).toHaveValue(null);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(getSubmitButton()).toHaveTextContent(buttonText);
    });
  });

  describe("with the Patron badge enabled", () => {
    const PATRON_COLOR = "#8e5bd9";
    const getBadgesMock = service.resources.getBadges as jest.MockedFunction<typeof service.resources.getBadges>;
    const patronFlag = { show_patron_badge: { defaultValue: true } };
    const submit = () => userEvent.click(getSubmitButton());

    beforeEach(() => {
      getBadgesMock.mockResolvedValue({
        badgesList: [{ id: "patron", name: "Patron", description: "Gives a lot", color: PATRON_COLOR }],
      });
    });

    it("shows the yearly amounts and the Patron note by default", () => {
      const { wrapper } = getHookWrapperWithClient(patronFlag);
      render(<DonationsBox />, { wrapper });

      expect(screen.getByText("$25")).toBeVisible();
      expect(screen.getByText(t("donations:patron_note2", { min_amount_with_currency: "US$50" }))).toBeVisible();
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
