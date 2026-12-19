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
const getYearRecapMock = service.yearRecap.getYearRecap as jest.MockedFunction<typeof service.yearRecap.getYearRecap>;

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

    expect(await screen.findByRole("link", { name: t("yearRecap:dashboard_card.open_button") })).toHaveAttribute(
      "href",
      yearRecapRoute,
    );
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
