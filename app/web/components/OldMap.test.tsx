import { render, screen } from "@testing-library/react";
import { LngLat, Map as MaplibreMap } from "maplibre-gl";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";

import OldMap from "./OldMap";

const { t } = i18n;

jest.mock("maplibre-gl");

const MockedMap = MaplibreMap as jest.MockedClass<typeof MaplibreMap>;
const CENTER = new LngLat(0, 0);
const ZOOM = 3;

describe("OldMap without WebGL", () => {
  beforeEach(() => {
    jest.spyOn(console, "warn").mockReturnValue(undefined);
    MockedMap.mockImplementation(() => {
      throw new Error("Failed to initialize WebGL");
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    MockedMap.mockReset();
  });

  it("shows the error panel with the reason and its buttons", () => {
    render(<OldMap initialCenter={CENTER} initialZoom={ZOOM} />, { wrapper });

    expect(screen.getByRole("heading", { name: t("global:error.fallback.title") })).toBeVisible();
    expect(screen.getByText(t("global:components.edit_location_map.no_map_support"))).toBeVisible();
    expect(screen.getByRole("button", { name: t("global:report.label") })).toBeVisible();
    expect(screen.getByRole("link", { name: t("global:error.fallback.home_page_link_label") })).toBeVisible();
    expect(screen.getByRole("button", { name: t("global:error.fallback.refresh_page_button_label") })).toBeVisible();
  });

  it("shows only the reason on a map that can't be interacted with", () => {
    render(<OldMap initialCenter={CENTER} initialZoom={ZOOM} interactive={false} />, { wrapper });

    expect(screen.getByText(t("global:components.edit_location_map.no_map_support"))).toBeVisible();
    expect(screen.queryByRole("button", { name: t("global:report.label") })).not.toBeInTheDocument();
  });
});
