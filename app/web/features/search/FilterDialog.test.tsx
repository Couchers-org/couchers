import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import { createMatchMedia } from "test/utils";

import FilterDialog from "./FilterDialog";
import { MapSearchProvider } from "./state/mapSearchContext";
import { initialState } from "./state/mapSearchReducers";

const { t } = i18n;

describe("FilterDialog keyword", () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  const renderDialog = (width: number) => {
    window.matchMedia = createMatchMedia(width);
    const onCloseDialog = jest.fn();
    render(
      <MapSearchProvider initialBbox={undefined} initialLocationName={undefined} initialFilters={{}}>
        <FilterDialog
          filters={{ ...initialState.filters, query: "board games" }}
          isOpen
          onCloseDialog={onCloseDialog}
          resetFilters={() => {}}
          updateFilter={() => {}}
        />
      </MapSearchProvider>,
      { wrapper },
    );
    return { onCloseDialog };
  };

  it("labels the filter switches and distinguishes the two house rules", () => {
    renderDialog(1280);
    expect(screen.getByLabelText(t("search:form.general_filters.has_references"))).toBeEnabled();
    expect(screen.getByRole("group", { name: t("search:form.rules.alcohol_allowed") })).toBeVisible();
    expect(screen.getByRole("group", { name: t("search:form.rules.smokes_at_home") })).toBeVisible();
  });

  it.each([
    ["the desktop dialog", 1280],
    ["the mobile sheet", 375],
  ])("keeps %s open when Enter is pressed in the keyword field", async (_label, width) => {
    const { onCloseDialog } = renderDialog(width);

    await userEvent.type(screen.getByLabelText(t("search:form.keywords.field_label")), "{Enter}");

    expect(onCloseDialog).not.toHaveBeenCalled();
  });

  it("applies and closes when Apply is pressed", async () => {
    const { onCloseDialog } = renderDialog(375);

    await userEvent.click(screen.getByRole("button", { name: t("search:form.submit_button_label") }));

    expect(onCloseDialog).toHaveBeenCalled();
  });
});
