import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LngLat } from "maplibre-gl";
import { useForm } from "react-hook-form";
import wrapper from "test/hookWrapper";
import i18n from "test/i18n";
import {
  HttpError,
  makePeliasTestFeature,
  mockPeliasAutocomplete,
  server,
  TEST_CITY_FEATURE,
  TEST_CITY_LABEL,
} from "test/restMock";
import { GeocodeResult } from "utils/hooks";

import LocationAutocomplete from "./LocationAutocomplete";

const { t } = i18n;

const submitAction = jest.fn();
const submitInvalidAction = jest.fn();

const LABEL = "My location autocomplete";

const renderForm = (
  defaultValue: GeocodeResult | "",
  onChange: (value: GeocodeResult | "") => void,
  showFullDisplayName = false,
  disableRegions = false,
) => {
  const Form = () => {
    const {
      control,
      handleSubmit,
      formState: { errors },
    } = useForm<GeocodeResult>();
    const onSubmit = handleSubmit(submitAction, submitInvalidAction);

    return (
      <form onSubmit={onSubmit}>
        <LocationAutocomplete
          control={control}
          defaultValue={defaultValue}
          onChange={onChange}
          name="location"
          label={LABEL}
          showFullDisplayName={showFullDisplayName}
          fieldError={errors.location?.message}
          disableRegions={disableRegions}
          requirePeliasGid={false}
          autocompleteContext="test"
        />
        <input type="submit" aria-label="submit" />
      </form>
    );
  };
  render(<Form />, { wrapper });
};

describe("LocationAutocomplete component", () => {
  beforeAll(() => {
    server.listen();
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });

  it("successfully searches and submits", async () => {
    mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
    const onChange = jest.fn();
    renderForm("", onChange);

    const input = (await screen.findByLabelText(LABEL)) as HTMLInputElement;
    expect(input).toBeVisible();

    const user = userEvent.setup();

    await user.type(input, "tes{enter}");

    const item = await screen.findByText("test city, test country");
    expect(item).toBeVisible();
    await user.click(item);
    expect(input).toHaveValue("test city, test country");

    const submitButton = await screen.findByRole("button", { name: "submit" });
    await user.click(submitButton);
    await waitFor(() => {
      expect(submitAction).toHaveBeenCalledWith(
        expect.objectContaining({
          location: {
            peliasGid: TEST_CITY_FEATURE.properties.gid,
            name: TEST_CITY_LABEL,
            simplifiedName: "test city, test country",
            location: { lng: 1.0, lat: 2.0 },
            isRegion: false,
            bbox: { minLon: 1, minLat: 1, maxLon: 1, maxLat: 1 },
          },
        }),
        expect.anything(),
      );
    });
  });

  it("shows places whose name doesn't contain the typed text", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        properties: {
          label: "Wrocław, Poland",
          name: "Wrocław",
          locality: "Wrocław",
          region: undefined,
          country: "Poland",
        },
      }),
    ]);
    renderForm("", jest.fn());

    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(LABEL), "Wroclaw{enter}");

    expect(await screen.findByText("Wrocław, Poland")).toBeVisible();
  });

  it("shows the search result's full display name if showFullDisplayName is true", async () => {
    mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
    const onChange = jest.fn();
    renderForm("", onChange, true);

    const user = userEvent.setup();

    await user.type(await screen.findByLabelText(LABEL), "tes{enter}");

    expect(await screen.findByText("test city, test county, test country")).toBeVisible();
  });

  it("shows the list of places using the button instead of enter", async () => {
    mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
    const onChange = jest.fn();
    renderForm("", onChange);

    const input = (await screen.findByLabelText(LABEL)) as HTMLInputElement;
    expect(input).toBeVisible();

    const user = userEvent.setup();

    await user.type(input, "tes");
    await user.click(
      screen.getByRole("button", {
        name: t("global:location_autocomplete.search_location_button"),
      }),
    );

    const item = await screen.findByText("test city, test country");
    expect(item).toBeVisible();
  });

  it("shows an error when submitting without selecting an option", async () => {
    mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
    const onChange = jest.fn();
    renderForm("", onChange);

    const input = (await screen.findByLabelText(LABEL)) as HTMLInputElement;
    expect(input).toBeVisible();

    const user = userEvent.setup();

    await user.type(input, "test{enter}");

    const alert = await screen.findByText(t("global:location_autocomplete.search_location_hint"));

    await waitFor(() => {
      expect(alert).toBeVisible();
    });
  });

  it("shows a default value and submits correctly when cleared", async () => {
    const onChange = jest.fn();
    renderForm(
      {
        name: "test location",
        simplifiedName: "test location",
        location: new LngLat(1, 2),
        bbox: { minLon: 1, minLat: 1, maxLon: 1, maxLat: 1 },
      },
      onChange,
    );

    const input = (await screen.findByLabelText(LABEL)) as HTMLInputElement;
    expect(input).toBeVisible();
    expect(input).toHaveValue("test location");

    const user = userEvent.setup();

    await user.clear(input);
    const submitButton = await screen.findByRole("button", { name: "submit" });
    await user.click(submitButton);

    await waitFor(() => {
      expect(submitAction).toHaveBeenCalledWith(
        expect.objectContaining({
          location: "",
        }),
        expect.anything(),
      );
    });
  });

  it("shows an error when the geocode lookup fails", async () => {
    mockPeliasAutocomplete(() => {
      throw new HttpError(400, "generic error");
    });

    renderForm("", () => {});

    const input = (await screen.findByLabelText(LABEL)) as HTMLInputElement;
    expect(input).toBeVisible();

    const user = userEvent.setup();

    await user.type(input, "test{enter}");

    const error = await screen.findByText("generic error");
    expect(error).toBeVisible();
  });

  it("shows an error when a region is selected and disableRegions is true", async () => {
    mockPeliasAutocomplete(() => [
      makePeliasTestFeature({
        properties: {
          layer: "country",
          label: "test country",
          name: "test country",
          locality: undefined,
          region: undefined,
          country: "test country",
        },
      }),
    ]);
    renderForm("", () => {}, false, true);

    const input = (await screen.findByLabelText(LABEL)) as HTMLInputElement;

    const user = userEvent.setup();

    await user.type(input, "tes{enter}");

    const item = await screen.findByText("test country");
    await user.click(item);

    const submitButton = await screen.findByRole("button", { name: "submit" });
    await user.click(submitButton);

    expect(await screen.findByText(t("global:location_autocomplete.more_specific"))).toBeVisible();
    expect(submitAction).not.toHaveBeenCalled();
  });
});
