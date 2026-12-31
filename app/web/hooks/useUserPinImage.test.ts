import { act, renderHook } from "@testing-library/react";
import { MapRef } from "react-map-gl/maplibre";

import { useUserPinImage } from "./useUserPinImage";

const makeMapRef = (imageAvailable = true) => {
  const map: { style: object | null } = { style: {} };
  const hasImage = jest.fn().mockReturnValue(false);
  const addImage = jest.fn(() => {
    hasImage.mockReturnValue(true);
  });
  const loadImage = jest.fn().mockResolvedValue(imageAvailable ? { data: {} } : undefined);
  const current = {
    getMap: () => map,
    loadImage,
    hasImage,
    addImage,
  } as unknown as MapRef;

  return { map, ref: { current } as React.RefObject<MapRef | null>, current, addImage, hasImage, loadImage };
};

describe("useUserPinImage", () => {
  it("loads the image when the map ref becomes available before its load handler runs", async () => {
    const { ref, current, addImage } = makeMapRef();
    ref.current = null;
    const { result } = renderHook(() => useUserPinImage(ref));

    ref.current = current;
    await act(async () => {
      await result.current.loadUserPinImage();
    });

    expect(result.current.isUserPinLoaded).toBe(true);
    expect(addImage).toHaveBeenCalledWith("user-pin", {}, { sdf: true });
  });

  it("keeps pins unmounted until the load handler registers the image", async () => {
    const { ref, addImage, loadImage } = makeMapRef();
    let finishImageLoad: (() => void) | undefined;
    loadImage.mockImplementation(
      () =>
        new Promise((resolve) => {
          finishImageLoad = () => resolve({ data: {} });
        }),
    );
    const { result } = renderHook(() => useUserPinImage(ref));
    let loading = Promise.resolve();

    act(() => {
      loading = result.current.loadUserPinImage();
    });

    expect(result.current.isUserPinLoaded).toBe(false);

    await act(async () => {
      finishImageLoad?.();
      await loading;
    });

    expect(addImage).toHaveBeenCalledWith("user-pin", {}, { sdf: true });
    expect(result.current.isUserPinLoaded).toBe(true);
  });

  it("leaves pins unmounted when the image is unavailable", async () => {
    const { ref, addImage } = makeMapRef(false);
    const { result } = renderHook(() => useUserPinImage(ref));

    await act(async () => {
      await result.current.loadUserPinImage();
    });

    expect(result.current.isUserPinLoaded).toBe(false);
    expect(addImage).not.toHaveBeenCalled();
  });

  it("leaves pins unmounted when the map context is lost while loading", async () => {
    const { ref, map, addImage, hasImage, loadImage } = makeMapRef();
    loadImage.mockImplementation(async () => {
      map.style = null;
      return { data: {} };
    });
    const { result } = renderHook(() => useUserPinImage(ref));

    await act(async () => {
      await result.current.loadUserPinImage();
    });

    expect(result.current.isUserPinLoaded).toBe(false);
    expect(addImage).not.toHaveBeenCalled();
    expect(hasImage).not.toHaveBeenCalled();
  });
});
