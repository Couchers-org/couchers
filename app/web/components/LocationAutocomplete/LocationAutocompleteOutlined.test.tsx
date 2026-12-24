import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import wrapper from "test/hookWrapper";
import { mockPeliasAutocomplete, server, TEST_CITY_FEATURE } from "test/restMock";

import LocationAutocompleteOutlined from "./LocationAutocompleteOutlined";

const LABEL = "Where to?";

describe("LocationAutocompleteOutlined", () => {
  beforeAll(() => {
    server.listen();
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });

  it("drops focus after a place is tapped so the mobile keyboard closes", async () => {
    mockPeliasAutocomplete(() => [TEST_CITY_FEATURE]);
    const onChange = jest.fn();
    render(
      <LocationAutocompleteOutlined
        name="location"
        label={LABEL}
        onChange={onChange}
        requirePeliasGid={false}
        autocompleteContext="test"
      />,
      { wrapper },
    );
    const user = userEvent.setup();

    const input = await screen.findByRole("combobox", { name: LABEL });
    await user.type(input, "tes{enter}");
    const option = await screen.findByText("test city, test country");
    // MUI detects touch via touchstart, which user-event doesn't fire
    fireEvent.touchStart(option);
    await user.click(option);

    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ simplifiedName: "test city, test country" }));
    expect(input).not.toHaveFocus();
  });
});
