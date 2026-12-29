import { ThemeProvider } from "@mui/material";
import { Accent, accents } from "appearance";
import { usePersistedState } from "platform/usePersistedState";
import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { createAppTheme, theme } from "theme";

type AccentPreference = { accent: Accent; setAccent: (value: Accent) => void };
const AccentContext = createContext<AccentPreference>({ accent: "berry", setAccent: () => undefined });
export const useAccent = () => useContext(AccentContext);

export default function AppearanceProvider({ children }: { children: ReactNode }) {
  const [saved, setAccent] = usePersistedState<Accent>("appearance.accent", "berry");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Use the same scheme for the server render and the first client render.
  const accent = mounted && Object.prototype.hasOwnProperty.call(accents, saved) ? saved : "berry";
  const appTheme = useMemo(() => (accent === "berry" ? theme : createAppTheme(accent)), [accent]);
  const preference = useMemo(() => ({ accent, setAccent }), [accent, setAccent]);
  return (
    <AccentContext.Provider value={preference}>
      <ThemeProvider theme={appTheme}>{children}</ThemeProvider>
    </AccentContext.Provider>
  );
}
