import { Check } from "@mui/icons-material";
import { Box, styled, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { useColorScheme } from "@mui/material/styles";
import { Accent, accents } from "appearance";
import { useAccent } from "components/AppearanceProvider";
import { useTranslation } from "i18n";
import { AUTH } from "i18n/namespaces";

const modes = ["light", "dark", "system"] as const;
const Swatch = styled("button")({
  display: "grid",
  placeItems: "center",
  border: "4px solid var(--mui-palette-background-paper)",
  width: 36,
  height: 36,
  borderRadius: "50%",
  cursor: "pointer",
  "@media (prefers-reduced-motion: no-preference)": {
    transition: "transform 160ms ease, outline-offset 160ms ease",
    "&:active": { transform: "scale(.94)" },
    "@media (hover:hover)": { "&:hover": { transform: "translateY(-2px)" } },
  },
  "&[aria-pressed=true], &:focus-visible": { outline: "2px solid var(--mui-palette-primary-main)" },
  "&:focus-visible": { outlineOffset: 3 },
});

export default function DarkModeSettings() {
  const { t } = useTranslation(AUTH);
  const { mode, setMode, systemMode } = useColorScheme();
  const { accent, setAccent } = useAccent();
  const dark = mode === "dark" || (mode === "system" && systemMode === "dark");
  if (!mode) return null;
  return (
    <Box sx={{ display: "grid", gap: 2, p: { xs: 2, sm: 2.75 } }}>
      <Typography variant="h2">{t("account_settings_page.appearance_section.title")}</Typography>
      <ToggleButtonGroup
        exclusive
        value={mode}
        onChange={(_, next) => {
          if (next) setMode(next);
        }}
        aria-label={t("account_settings_page.appearance_section.change_mode")}
        sx={{
          width: "100%",
          maxWidth: 385,
          p: 0.5,
          borderRadius: "28px",
          bgcolor: "action.hover",
          "& .MuiToggleButtonGroup-grouped": {
            flex: 1,
            minWidth: 0,
            borderRadius: "24px",
            border: 0,
            py: 1,
            "&.Mui-selected,&.Mui-selected:hover": { bgcolor: "primary.main", color: "primary.contrastText" },
          },
        }}
      >
        {modes.map((value) => (
          <ToggleButton key={value} value={value}>
            {t(`account_settings_page.appearance_section.modes.${value}`)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <Box sx={{ display: "flex", justifyContent: "space-between" }}>
        <Typography component="span" id="accent-label" variant="body2">
          {t("account_settings_page.appearance_section.accent")}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t(`account_settings_page.appearance_section.accents.${accent}`)}
        </Typography>
      </Box>
      <Box role="group" aria-labelledby="accent-label" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
        {(Object.keys(accents) as Accent[]).map((value) => {
          const label = t(`account_settings_page.appearance_section.accents.${value}`);
          return (
            <Swatch
              type="button"
              key={value}
              aria-pressed={value === accent}
              title={label}
              aria-label={label}
              style={{
                backgroundColor: accents[value][dark ? 1 : 0],
                color: "var(--mui-palette-primary-contrastText)",
              }}
              onClick={() => setAccent(value)}
            >
              {value === accent && <Check fontSize="small" />}
            </Swatch>
          );
        })}
      </Box>
    </Box>
  );
}
