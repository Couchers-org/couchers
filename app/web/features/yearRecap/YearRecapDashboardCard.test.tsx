import { render, screen, waitFor } from "@testing-library/react";
import { RpcError, StatusCode } from "grpc-web";
import { yearRecapRoute } from "routes";
import { service } from "service";
import { fullYearRecap } from "test/fixtures/yearRecap";
import { getHookWrapperWithClient } from "test/hookWrapper";
import i18n from "test/i18n";
import { addDefaultUser } from "test/utils";

import { YEAR_RECAP_FLAG } from "./constants";
import YearRecapDashboardCard from "./YearRecapDashboardCard";

const { t } = i18n;
const getYearRecapMock = service.account.getYearRecap as jest.MockedFunction<typeof service.account.getYearRecap>;

function renderCard(isFlagOn = true) {
  const { wrapper } = getHookWrapperWithClient({ [YEAR_RECAP_FLAG]: { defaultValue: isFlagOn } });
  render(<YearRecapDashboardCard />, { wrapper });
}

describe("YearRecapDashboardCard", () => {
  beforeEach(() => {
    addDefaultUser();
    getYearRecapMock.mockResolvedValue(fullYearRecap);
  });

  it("links to the member's recap while it's on", async () => {
    renderCard();

    const link = await screen.findByRole("link", { name: t("yearRecap:dashboard_card.open_button") });
    // a fresh ?open= each time, so the app doesn't reuse a recap screen a postcard link moved on from
    expect(link.getAttribute("href")).toMatch(new RegExp(`^${yearRecapRoute}\\?open=\\d+$`));
  });

  it("isn't there for members without a recap", async () => {
    getYearRecapMock.mockRejectedValue(new RpcError(StatusCode.NOT_FOUND, "You don't have a year in review.", {}));
    renderCard();

    await waitFor(() => expect(getYearRecapMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("link", { name: t("yearRecap:dashboard_card.open_button") })).not.toBeInTheDocument();
  });

  it("isn't there while it's off", () => {
    renderCard(false);

    expect(screen.queryByRole("link", { name: t("yearRecap:dashboard_card.open_button") })).not.toBeInTheDocument();
    expect(getYearRecapMock).not.toHaveBeenCalled();
  });
});
