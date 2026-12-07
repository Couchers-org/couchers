import { Appearance } from "react-native";

// Applies the web app's colour mode ("light", "dark", or null to follow the system).
export function applyWebColorScheme(mode: unknown) {
  if (mode === null) {
    // RN 0.82+ wants "unspecified"; null makes useColorScheme return null.
    Appearance.setColorScheme("unspecified");
  } else if (mode === "light" || mode === "dark") {
    // Skip no-op sets: on some Samsung builds they echo back into the
    // WebView's prefers-color-scheme and loop.
    if (Appearance.getColorScheme() !== mode) {
      Appearance.setColorScheme(mode);
    }
  }
}
