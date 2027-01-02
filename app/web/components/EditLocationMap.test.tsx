import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MapUI from "components/OldMap";
import { LngLat, Map as MaplibreMap } from "maplibre-gl";
import { useEffect } from "react";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import {
  makePeliasTestFeature,
  mockPeliasAutocomplete,
  mockPeliasReverse,
  mockPosition,
  mockPositionError,
  server,
  TEST_CITY_FEATURE,
  TEST_CITY_LABEL,
} from "test/restMock";
import { resetFailoverState } from "utils/geocode";

import EditLocationMap from "./EditLocationMap";

const { t } = i18n;

jest.mock("components/OldMap");
jest.mock("maplibre-gl");

const getCanvasMock = MaplibreMap.prototype.getCanvas as jest.Mock;
const MapMock = MapUI as jest.Mock;
const wrapMock = LngLat.prototype.wrap as jest.Mock;
const getSourceMock = MaplibreMap.prototype.getSource as jest.Mock;

describe("Edit location map", () => {
  beforeEach(() => {
    getCanvasMock.mockImplementation(() => ({
      style: {
        set cursor(value: string) {},
      },
    }));
    getSourceMock.mockImplementation(() => {
      return {
        setData: jest.fn(),
      };
    });

    wrapMock.mockReturnThis();

    MapMock.mockImplementation(({ postMapInitialize }) => {
      useEffect(() => {
        postMapInitialize?.(
          new MaplibreMap({
            container: document.createElement("div"),
            style: "mapbox://styles/mapbox/streets-v11",
          }),
        );
      });
      return <div>Map</div>;
    });
  });

  beforeAll(() => {
    server.listen();
  });

  afterEach(() => {
    server.resetHandlers();
    resetFailoverState();
  });

  afterAll(() => {
    server.close();
  });

  describe("The 'Display Location' label", () => {
    it("is not shrunk when the location is empty", async () => {
      render(
        <EditLocationMap
          initialLocation={{
            address: "",
            lat: 1,
            lng: 2,
            radius: 100,
          }}
          updateLocation={jest.fn()}
        />,
        { wrapper },
      );
      await waitFor(() =>
        expect(screen.getByText(t("global:components.edit_location_map.display_location_label"))).toHaveAttribute(
          "data-shrink",
          "false",
        ),
      );
    });

    it("is shrunk when there is a default location", async () => {
      render(
        <EditLocationMap
          initialLocation={{
            address: "test location",
            lat: 1,
            lng: 2,
            radius: 100,
          }}
          updateLocation={jest.fn()}
        />,
        { wrapper },
      );
      await waitFor(() =>
        expect(screen.getByText(t("global:components.edit_location_map.display_location_label"))).toHaveAttribute(
          "data-shrink",
          "true",
        ),
      );
    });

    it("is shrunk again when being populated from a search result", async () => {
      mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
      const updateLocation = jest.fn();
      render(
        <EditLocationMap
          initialLocation={{
            address: "",
            lat: 1,
            lng: 2,
            radius: 100,
          }}
          updateLocation={updateLocation}
        />,
        { wrapper },
      );

      const user = userEvent.setup();

      await user.type(
        screen.getByLabelText(t("global:components.edit_location_map.search_location_label")),
        "test{enter}",
      );
      await user.click(
        await screen.findByRole("option", {
          name: TEST_CITY_LABEL,
        }),
      );

      expect(screen.getByText(t("global:components.edit_location_map.display_location_label"))).toHaveAttribute(
        "data-shrink",
        "true",
      );
      expect(screen.getByLabelText(t("global:components.edit_location_map.display_location_label"))).toHaveValue(
        "test city, test country",
      );
      await waitFor(() => {
        expect(screen.getByRole("combobox").classList.contains("MuiAutocomplete-loading")).toBe(false);
        expect(updateLocation).toHaveBeenCalledTimes(1);
      });
    });

    it("still accepts a search result when the map style is gone", async () => {
      mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
      MapMock.mockImplementation(({ postMapInitialize }) => {
        useEffect(() => {
          const instance = new MaplibreMap({
            container: document.createElement("div"),
            style: "mapbox://styles/mapbox/streets-v11",
          });
          Object.defineProperty(instance, "style", {
            configurable: true,
            value: null,
          });
          instance.flyTo = jest.fn(() => {
            throw new TypeError("Cannot read properties of null");
          });
          instance.setLayoutProperty = jest.fn(() => {
            throw new TypeError("Cannot read properties of null");
          });
          postMapInitialize?.(instance);
        });
        return <div>Map</div>;
      });

      const updateLocation = jest.fn();
      render(
        <EditLocationMap
          initialLocation={{
            address: "",
            lat: 1,
            lng: 2,
            radius: 100,
          }}
          updateLocation={updateLocation}
        />,
        { wrapper },
      );

      const user = userEvent.setup();
      await user.type(
        screen.getByLabelText(t("global:components.edit_location_map.search_location_label")),
        "test{enter}",
      );
      await user.click(
        await screen.findByRole("option", {
          name: "test city, test county, test country",
        }),
      );

      await waitFor(() => {
        expect(updateLocation).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('the "use my location" button', () => {
    const BUTTON = t("global:use_my_location.button_a11y");

    const renderMap = (updateLocation = jest.fn()) => {
      render(
        <EditLocationMap
          initialLocation={{ address: "", lat: 0, lng: 0, radius: 100 }}
          updateLocation={updateLocation}
        />,
        { wrapper },
      );
      return updateLocation;
    };

    it("fills the display address from the device position", async () => {
      mockPosition(48.8566, 2.3522);
      mockPeliasReverse(() => [
        makePeliasTestFeature({
          geometry: { type: "Point", coordinates: [2.3522, 48.8566] },
          properties: {
            label: "Paris, Île-de-France, France",
            name: "Paris",
            locality: "Paris",
            region: "Île-de-France",
            country: "France",
          },
        }),
      ]);
      const updateLocation = renderMap();
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: BUTTON }));

      await waitFor(() => {
        expect(screen.getByLabelText(t("global:components.edit_location_map.display_location_label"))).toHaveValue(
          "Paris, Île-de-France, France",
        );
      });
      expect(updateLocation).toHaveBeenCalled();
    });

    it("explains a denied permission and leaves the address editable", async () => {
      mockPositionError();
      renderMap();
      const user = userEvent.setup();

      await user.click(await screen.findByRole("button", { name: BUTTON }));

      expect(await screen.findByText(t("global:use_my_location.permission_denied_error"))).toBeVisible();

      const addressField = screen.getByLabelText(t("global:components.edit_location_map.display_location_label"));
      await user.type(addressField, "Somewhere");
      expect(addressField).toHaveValue("Somewhere");
    });
  });

  it("does not ask for the device position when a blank form loads", async () => {
    const getCurrentPosition = jest.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition } });
    const onceMock = MaplibreMap.prototype.once as jest.Mock;
    onceMock.mockClear();

    render(<EditLocationMap updateLocation={jest.fn()} />, { wrapper });
    await screen.findByText("Map");

    const loadHandler = onceMock.mock.calls.find(([event]) => event === "load")?.[1];
    expect(loadHandler).toBeDefined();
    act(() => loadHandler());

    expect(getCurrentPosition).not.toHaveBeenCalled();
  });
});
