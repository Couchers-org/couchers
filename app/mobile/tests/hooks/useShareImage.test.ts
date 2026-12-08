import { renderHook } from "@testing-library/react-native";
import * as Sharing from "expo-sharing";
import { Alert } from "react-native";

import { useShareImage } from "@/hooks/useShareImage";

const mockWrite = jest.fn();

jest.mock("expo-file-system", () => ({
  Paths: { cache: { uri: "file:///cache/" } },
  File: jest.fn().mockImplementation((dir: { uri: string }, name: string) => ({
    uri: `${dir.uri}${name}`,
    write: mockWrite,
  })),
}));

jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(),
  shareAsync: jest.fn(),
}));

jest.mock("react-i18next", () => ({
  useTranslation: jest.fn(() => ({
    t: (key: string) => key,
  })),
}));

const image = {
  imageBase64: "iVBORw0KGgo=",
  fileName: "couchers-postcard.png",
  mimeType: "image/png" as const,
  message: "Tag @couchersorg",
};

describe("useShareImage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(true);
  });

  it("saves the image and opens the share sheet with it", async () => {
    const { result } = renderHook(() => useShareImage());

    await result.current.shareImage(image);

    expect(mockWrite).toHaveBeenCalledWith("iVBORw0KGgo=", {
      encoding: "base64",
    });
    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      "file:///cache/couchers-postcard.png",
      {
        mimeType: "image/png",
        dialogTitle: "common.share_image",
        UTI: "public.png",
      },
    );
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it("keeps the file name inside the cache directory", async () => {
    const { result } = renderHook(() => useShareImage());

    await result.current.shareImage({ ...image, fileName: "../../evil.png" });

    expect(Sharing.shareAsync).toHaveBeenCalledWith(
      "file:///cache/.._.._evil.png",
      expect.anything(),
    );
  });

  it("tells the user when sharing isn't available", async () => {
    (Sharing.isAvailableAsync as jest.Mock).mockResolvedValue(false);
    const { result } = renderHook(() => useShareImage());

    await result.current.shareImage(image);

    expect(mockWrite).not.toHaveBeenCalled();
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith("errors.share_image_unavailable");
  });

  it("shows an error when the image can't be saved", async () => {
    mockWrite.mockImplementationOnce(() => {
      throw new Error("Disk full");
    });
    const { result } = renderHook(() => useShareImage());

    await result.current.shareImage(image);

    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith("errors.share_image_failed");
  });

  it("shows an error when the share sheet can't be opened", async () => {
    (Sharing.shareAsync as jest.Mock).mockRejectedValue(
      new Error("No activity found"),
    );
    const { result } = renderHook(() => useShareImage());

    await result.current.shareImage(image);

    expect(Alert.alert).toHaveBeenCalledWith("errors.share_image_failed");
  });
});
