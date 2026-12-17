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

describe("OldMap", () => {
  beforeEach(() => {
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("creates the map once and shows no unsupported message", () => {
    render(<OldMap initialCenter={CENTER} initialZoom={ZOOM} />, { wrapper });

    expect(MockedMap).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t("search:no_map_support"))).not.toBeInTheDocument();
  });

  it("shows the unsupported message when the map can't start", () => {
    MockedMap.mockImplementationOnce(() => {
      throw new Error("Failed to initialize WebGL");
    });

    render(<OldMap initialCenter={CENTER} initialZoom={ZOOM} />, { wrapper });

    expect(screen.getByText(t("search:no_map_support"))).toBeVisible();
  });
});
