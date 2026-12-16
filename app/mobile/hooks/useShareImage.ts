import { File, Paths } from "expo-file-system";
import { isAvailableAsync, shareAsync } from "expo-sharing";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";

// Sent by the web app's sendNativeShareImage (app/web/utils/nativeLink.ts)
export interface ShareImageData {
  imageBase64: string; // without the data: prefix
  fileName: string;
  mimeType: "image/png";
  // expo-sharing can't attach text, so this isn't passed on yet
  message: string;
}

/**
 * Saves the image to the cache directory and opens the OS share sheet with it
 */
export function useShareImage() {
  const { t } = useTranslation();

  const shareImage = useCallback(
    async (image: ShareImageData) => {
      try {
        if (!(await isAvailableAsync())) {
          Alert.alert(t("errors.share_image_unavailable"));
          return;
        }

        // The name comes from the web page, so keep it to a plain file name
        const fileName = image.fileName.replace(/[^\w.-]/g, "_");
        const file = new File(Paths.cache, fileName);
        file.write(image.imageBase64, { encoding: "base64" });

        await shareAsync(file.uri, {
          mimeType: "image/png",
          dialogTitle: t("common.share_image"),
          UTI: "public.png",
        });
      } catch (error) {
        if (__DEV__) {
          console.error("Share image error:", error);
        }
        Alert.alert(t("errors.share_image_failed"));
      }
    },
    [t],
  );

  return { shareImage };
}
