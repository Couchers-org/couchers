import type { Map as MaplibreMap } from "maplibre-gl";

import { isMapAvailable } from "./isMapAvailable";

describe("isMapAvailable", () => {
  it("is false without a map", () => {
    expect(isMapAvailable(null)).toBe(false);
    expect(isMapAvailable(undefined)).toBe(false);
  });

  it("is false once MapLibre has dropped the style (lost WebGL context)", () => {
    expect(isMapAvailable({ style: null } as unknown as MaplibreMap)).toBe(false);
  });

  it("is true for a map with a style", () => {
    expect(isMapAvailable({ style: {} } as unknown as MaplibreMap)).toBe(true);
  });
});
