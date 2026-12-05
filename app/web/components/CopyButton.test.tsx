import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";

import CopyButton from "./CopyButton";

const { t } = i18n;

function mockClipboard(writeText: jest.Mock) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

describe("CopyButton", () => {
  it("copies the text and confirms it in the tooltip, not beside the icon", async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    render(<CopyButton text="https://couchers.org" />, { wrapper });

    await userEvent.click(screen.getByRole("button", { name: t("global:copy_button.a11y") }));

    expect(writeText).toHaveBeenCalledWith("https://couchers.org");
    expect(await screen.findByRole("tooltip")).toHaveTextContent(t("global:copy_button.copied_message"));
    expect(screen.getByRole("status")).toHaveTextContent(t("global:copy_button.copied_message"));
  });

  it("tells the user when copying fails", async () => {
    mockClipboard(jest.fn().mockRejectedValue(new Error("denied")));
    render(<CopyButton text="https://couchers.org" />, { wrapper });

    await userEvent.click(screen.getByRole("button", { name: t("global:copy_button.a11y") }));

    expect(await screen.findByRole("tooltip")).toHaveTextContent(t("global:copy_button.failed_message"));
    expect(screen.getByRole("status")).not.toHaveTextContent(t("global:copy_button.copied_message"));
  });
});
