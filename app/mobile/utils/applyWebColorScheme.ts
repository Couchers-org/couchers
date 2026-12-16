import { Appearance } from "react-native";

type WebColorScheme = "light" | "dark" | null;

// Apps start following the system, so null needs no call until an override is set.
let appliedMode: WebColorScheme = null;

// Applies the web app's colour mode ("light", "dark", or null to follow the system).
// Every WebView sends its mode on load, so skip no-op calls: re-applying flashes the
// theme on iOS, and on some Samsung builds echoes back into the WebView and loops.
export function applyWebColorScheme(mode: unknown) {
  if (mode === null) {
    if (appliedMode === null) return;
    appliedMode = null;
    // RN 0.82+ wants "unspecified"; null makes useColorScheme return null.
    Appearance.setColorScheme("unspecified");
  } else if (mode === "light" || mode === "dark") {
    appliedMode = mode;
    // Compare with the live value: Android can drop the override (e.g. when a
    // WebView is created), so a remembered value could skip a needed re-apply.
    if (Appearance.getColorScheme() !== mode) {
      Appearance.setColorScheme(mode);
    }
  }
}

export function resetAppliedWebColorSchemeForTests() {
  appliedMode = null;
}
