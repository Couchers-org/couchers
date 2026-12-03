import { render, screen } from "@testing-library/react";
import { yearRecapRoute } from "routes";
import { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";
import { addDefaultUser } from "test/utils";

import { YEAR_RECAP_FLAG } from "./constants";
import YearRecapDashboardCard from "./YearRecapDashboardCard";

const { t } = i18n;

describe("YearRecapDashboardCard", () => {
  beforeEach(() => addDefaultUser());

  it("links to the recap while it's on", () => {
    const { wrapper } = getHookWrapperWithClient({ [YEAR_RECAP_FLAG]: { defaultValue: true } });
    render(<YearRecapDashboardCard />, { wrapper });

    expect(screen.getByRole("link", { name: t("yearRecap:dashboard_card.open_button") })).toHaveAttribute(
      "href",
      yearRecapRoute,
    );
  });

  it("isn't there while it's off", () => {
    const { wrapper } = getHookWrapperWithClient({ [YEAR_RECAP_FLAG]: { defaultValue: false } });
    render(<YearRecapDashboardCard />, { wrapper });

    expect(screen.queryByRole("link", { name: t("yearRecap:dashboard_card.open_button") })).not.toBeInTheDocument();
  });
});
