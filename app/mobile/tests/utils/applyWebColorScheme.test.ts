import { Appearance } from "react-native";

import {
  applyWebColorScheme,
  resetAppliedWebColorSchemeForTests,
} from "@/utils/applyWebColorScheme";

describe("applyWebColorScheme", () => {
  let setColorScheme: jest.SpyInstance;
  let currentScheme: "light" | "dark" = "light";

  beforeEach(() => {
    resetAppliedWebColorSchemeForTests();
    currentScheme = "light";
    jest
      .spyOn(Appearance, "getColorScheme")
      .mockImplementation(() => currentScheme);
    setColorScheme = jest
      .spyOn(Appearance, "setColorScheme")
      .mockImplementation((mode) => {
        if (mode === "light" || mode === "dark") currentScheme = mode;
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("does nothing when following the system, as the app already does", () => {
    applyWebColorScheme(null);
    expect(setColorScheme).not.toHaveBeenCalled();
  });

  it("applies an explicit mode once, even when every WebView reports it", () => {
    applyWebColorScheme("dark");
    applyWebColorScheme("dark");
    applyWebColorScheme("dark");
    expect(setColorScheme).toHaveBeenCalledTimes(1);
    expect(setColorScheme).toHaveBeenCalledWith("dark");
  });

  it("re-applies an explicit mode if the OS dropped the override", () => {
    applyWebColorScheme("dark");
    currentScheme = "light"; // e.g. Android resetting it when a WebView is created
    applyWebColorScheme("dark");
    expect(setColorScheme).toHaveBeenCalledTimes(2);
  });

  it("goes back to following the system with 'unspecified'", () => {
    applyWebColorScheme("dark");
    applyWebColorScheme(null);
    expect(setColorScheme).toHaveBeenLastCalledWith("unspecified");
  });

  it("switches between explicit modes", () => {
    applyWebColorScheme("dark");
    applyWebColorScheme("light");
    expect(setColorScheme).toHaveBeenLastCalledWith("light");
  });

  it("ignores unknown values", () => {
    applyWebColorScheme("sepia");
    applyWebColorScheme(undefined);
    expect(setColorScheme).not.toHaveBeenCalled();
  });
});
