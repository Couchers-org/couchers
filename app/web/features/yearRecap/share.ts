import { toPng } from "html-to-image";
import { sendNativeShareImage } from "utils/nativeLink";

import { SHARE_IMAGE_WIDTH } from "./constants";

const UBUNTU_FONT_CSS_URL = "https://cdn.couchers.org/fonts/ubuntu/ubuntu.css";
// the weights and styles the postcards use
const POSTCARD_FONT_FACES = /font-style: (normal; font-weight: (400|500|700)|italic; font-weight: 500);/;

let fontEmbedCss: Promise<string> | undefined;

async function toDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The Ubuntu font as @font-face rules with the font files inlined, for the share image. html-to-image would otherwise
 * try to read the font stylesheet itself, which the browser blocks because it's on another domain.
 */
async function loadFontEmbedCss(): Promise<string> {
  const css = await (await fetch(UBUNTU_FONT_CSS_URL)).text();
  const faces = (css.match(/@font-face\s*{[^}]*}/g) ?? []).filter((face) =>
    POSTCARD_FONT_FACES.test(face.replace(/\s+/g, " ")),
  );
  return (
    await Promise.all(
      faces.map(async (face) => {
        const woff2 = face.match(/url\(([^)]+\.woff2)\)/)?.[1];
        if (!woff2) return face;
        const src = `src: url(${await toDataUrl(woff2)}) format("woff2");`;
        return face.replace(/src:[^;]*;/, src);
      }),
    )
  ).join("\n");
}

/** Turns a postcard into a PNG data URL at share size (1080px wide) */
export async function postcardToPng(node: HTMLElement): Promise<string> {
  fontEmbedCss ??= loadFontEmbedCss().catch((error: unknown) => {
    // try again next time rather than caching the failure
    fontEmbedCss = undefined;
    throw error;
  });
  return toPng(node, {
    pixelRatio: SHARE_IMAGE_WIDTH / node.offsetWidth,
    fontEmbedCSS: await fontEmbedCss,
  });
}

function dataUrlToFile(dataUrl: string, fileName: string): File {
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), (char) => char.charCodeAt(0));
  return new File([bytes], fileName, { type: "image/png" });
}

/**
 * Copies text that's still loading. Call it straight from the tap: Safari only allows a copy during the tap,
 * and ClipboardItem lets the text arrive later. Resolves to whether it was copied.
 */
export function copyText(text: Promise<string>): Promise<boolean> {
  if (!navigator.clipboard) return Promise.resolve(false);
  const copying =
    typeof ClipboardItem !== "undefined" && navigator.clipboard.write
      ? navigator.clipboard.write([
          new ClipboardItem({ "text/plain": text.then((value) => new Blob([value], { type: "text/plain" })) }),
        ])
      : text.then((value) => navigator.clipboard.writeText(value));
  // the browser or the member can refuse clipboard access
  return copying.then(
    () => true,
    () => false,
  );
}

/** How the postcard went out, for analytics */
export type ShareMethod = "app" | "system" | "download" | "cancelled";

interface ShareOptions {
  dataUrl: string;
  fileName: string;
  text: string;
  /** In the app, which opens the phone's share sheet */
  isInApp: boolean;
}

/**
 * Shares the image: the phone's share sheet in the app, the system share in phone browsers, and a download
 * everywhere else. Resolves when the share sheet closes, including when the member cancels.
 */
export async function sharePostcard({ dataUrl, fileName, text, isInApp }: ShareOptions): Promise<ShareMethod> {
  if (isInApp) {
    sendNativeShareImage({ imageBase64: dataUrl.split(",")[1], fileName, mimeType: "image/png", message: text });
    return "app";
  }

  const file = dataUrlToFile(dataUrl, fileName);
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
    } catch (error) {
      // the member closed the share sheet
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      throw error;
    }
    return "system";
  }

  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = fileName;
  link.click();
  return "download";
}
