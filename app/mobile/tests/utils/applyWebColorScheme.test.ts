import { Appearance } from "react-native";

import { applyWebColorScheme } from "@/utils/applyWebColorScheme";

describe("applyWebColorScheme", () => {
  let setColorScheme: jest.SpyInstance;

  beforeEach(() => {
    setColorScheme = jest
      .spyOn(Appearance, "setColorScheme")
      .mockImplementation(() => {});
    jest.spyOn(Appearance, "getColorScheme").mockReturnValue("light");
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("follows the system when the web sends null", () => {
    applyWebColorScheme(null);
    expect(setColorScheme).toHaveBeenCalledWith("unspecified");
  });

  it("applies an explicit mode", () => {
    applyWebColorScheme("dark");
    expect(setColorScheme).toHaveBeenCalledWith("dark");
  });

  it("skips setting the mode that is already active", () => {
    applyWebColorScheme("light");
    expect(setColorScheme).not.toHaveBeenCalled();
  });

  it("ignores unknown values", () => {
    applyWebColorScheme("sepia");
    applyWebColorScheme(undefined);
    expect(setColorScheme).not.toHaveBeenCalled();
  });
});
