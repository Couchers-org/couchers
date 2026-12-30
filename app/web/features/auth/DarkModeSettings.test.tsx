import type { CssVarsTheme, Theme } from "@mui/material/styles";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AppearanceProvider from "components/AppearanceProvider";
import i18n from "test/i18n";
import { createAppTheme } from "theme";

import DarkModeSettings from "./DarkModeSettings";

const { t } = i18n;

describe("Appearance settings", () => {
  afterEach(() => localStorage.removeItem("appearance.accent"));

  it("remembers the accent after remounting", async () => {
    const user = userEvent.setup();
    const ocean = t("auth:account_settings_page.appearance_section.accents.ocean");
    const { unmount } = render(<DarkModeSettings />, { wrapper: AppearanceProvider });
    await user.click(await screen.findByRole("button", { name: ocean }));
    unmount();
    render(<DarkModeSettings />, { wrapper: AppearanceProvider });
    expect(await screen.findByRole("button", { name: ocean, pressed: true })).toBeVisible();
  });

  it("keeps the brand and backgrounds stable across light and dark accents", () => {
    const berry = createAppTheme("berry") as Theme & CssVarsTheme;
    const ocean = createAppTheme("ocean") as Theme & CssVarsTheme;
    for (const mode of ["light", "dark"] as const) {
      const first = berry.colorSchemes[mode]!.palette;
      const second = ocean.colorSchemes[mode]!.palette;
      expect(first.primary.main).not.toBe(second.primary.main);
      expect(first.secondary.main).toBe(second.secondary.main);
      expect(first.background).toEqual(second.background);
    }
  });
});
