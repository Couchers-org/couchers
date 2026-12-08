import { MapRef } from "react-map-gl/maplibre";

import { clearMapFeatureState, loadMapUserPins, setMapFeatureState } from "./mapUtils";

// A map whose style MapLibre has dropped after a WebGL context loss: methods that
// dereference the style throw, like the real thing.
const lostStyleError = () => {
  throw new TypeError("Cannot read properties of null (reading 'removeFeatureState')");
};

const makeMapRef = (hasStyle: boolean) => {
  const map = { style: hasStyle ? {} : null, removeFeatureState: jest.fn() };
  const ref = {
    getMap: () => map,
    setFeatureState: jest.fn(),
    loadImage: jest.fn().mockResolvedValue({ data: {} }),
    hasImage: jest.fn().mockReturnValue(false),
    addImage: jest.fn(),
  };
  if (!hasStyle) {
    map.removeFeatureState.mockImplementation(lostStyleError);
    ref.setFeatureState.mockImplementation(lostStyleError);
    ref.hasImage.mockImplementation(lostStyleError);
    ref.addImage.mockImplementation(lostStyleError);
  }
  return { current: ref as unknown as MapRef, map, ref };
};

describe("map helpers on a map that lost its graphics context", () => {
  it("clears feature state on a healthy map", () => {
    const { current, map } = makeMapRef(true);
    clearMapFeatureState({ current });
    expect(map.removeFeatureState).toHaveBeenCalledTimes(1);
  });

  it("does not throw when clearing feature state", () => {
    const { current } = makeMapRef(false);
    expect(() => clearMapFeatureState({ current })).not.toThrow();
  });

  it("sets feature state on a healthy map", () => {
    const { current, ref } = makeMapRef(true);
    setMapFeatureState({ current }, "1", true);
    expect(ref.setFeatureState).toHaveBeenCalledTimes(1);
  });

  it("does not throw when setting feature state", () => {
    const { current } = makeMapRef(false);
    expect(() => setMapFeatureState({ current }, "1", true)).not.toThrow();
  });

  it("adds the user pin image on a healthy map", async () => {
    const { current, ref } = makeMapRef(true);
    await loadMapUserPins({ current });
    expect(ref.addImage).toHaveBeenCalledTimes(1);
  });

  it("does not throw when loading the user pin image", async () => {
    const { current } = makeMapRef(false);
    await expect(loadMapUserPins({ current })).resolves.toBeUndefined();
  });
});
