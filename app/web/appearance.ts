import { ThemeOptions } from "@mui/material/styles";

// Accent pairs are independent of neutral surfaces, the orange brand and status colors.
export const accents = {
  teal: ["#006b63", "#78d7cb"],
  berry: ["#8b4a61", "#ffb0c9"],
  violet: ["#69538c", "#d4bbff"],
  ocean: ["#405e97", "#afc6ff"],
  moss: ["#46662d", "#adcf8c"],
  clay: ["#904b33", "#ffb59b"],
} as const;
export type Accent = keyof typeof accents;

export const surfaceComponents: ThemeOptions["components"] = {
  MuiSwitch: {
    styleOverrides: {
      root: {
        width: 56,
        height: 40,
        padding: 8,
        "& .MuiSwitch-track": { borderRadius: 24, opacity: 1, backgroundColor: "var(--mui-palette-grey-300)" },
        "& .MuiSwitch-thumb": { width: 18, height: 18, boxShadow: "0 1px 4px #0002" },
        "& .MuiSwitch-switchBase": {
          padding: 11,
          color: "var(--mui-palette-common-white)",
          "&.Mui-checked": { transform: "translateX(16px)", color: "var(--mui-palette-primary-contrastText)" },
          "&.Mui-checked + .MuiSwitch-track": { opacity: 1, backgroundColor: "var(--mui-palette-primary-main)" },
          "&.Mui-disabled, &.Mui-disabled + .MuiSwitch-track": { opacity: 0.45 },
          "&.Mui-focusVisible + .MuiSwitch-track": {
            outline: "2px solid var(--mui-palette-primary-main)",
            outlineOffset: 3,
          },
        },
        "&.MuiSwitch-sizeSmall": {
          width: 48,
          height: 36,
          "& .MuiSwitch-thumb": { width: 14, height: 14 },
          "& .MuiSwitch-switchBase.Mui-checked": { transform: "translateX(12px)" },
        },
        "@media (prefers-reduced-motion: reduce)": {
          "& .MuiSwitch-switchBase, & .MuiSwitch-track": { transition: "none" },
        },
      },
    },
  },
  MuiButton: {
    defaultProps: { disableElevation: true },
    styleOverrides: {
      root: {
        borderRadius: 999,
        fontWeight: 500,
        lineHeight: 1.4,
        minHeight: 40,
        paddingInline: 18,
        "&.MuiButton-text": { paddingInline: 12 },
        "&.MuiButton-sizeSmall": { minHeight: 34, paddingInline: 12 },
        "&.MuiButton-sizeLarge": { minHeight: 48, paddingInline: 24 },
      },
    },
  },
  MuiButtonBase: {
    defaultProps: { disableRipple: true },
    styleOverrides: {
      root: {
        "&:focus-visible": { outline: "2px solid var(--mui-palette-primary-main)", outlineOffset: 2 },
      },
    },
  },
  MuiCard: {
    defaultProps: { elevation: 0 },
    styleOverrides: {
      root: {
        backgroundImage: "none",
        borderRadius: 20,
        border: "1px solid var(--mui-palette-divider)",
      },
    },
  },
  MuiCardContent: {
    styleOverrides: { root: { padding: 20, "&:last-child": { paddingBottom: 20 } } },
  },
  MuiOutlinedInput: {
    styleOverrides: {
      root: {
        borderRadius: 14,
        backgroundColor: "var(--mui-palette-background-paper)",
        "& .MuiOutlinedInput-notchedOutline": { borderColor: "var(--mui-palette-grey-300)" },
        "&.Mui-focused": { boxShadow: "0 0 0 3px var(--mui-palette-action-selected)" },
      },
    },
  },
  MuiSelect: {
    styleOverrides: {
      icon: { right: "auto", insetInlineEnd: 13, color: "var(--mui-palette-text-secondary)" },
      select: { "&&": { paddingInlineEnd: 44 } },
    },
  },
  MuiNativeSelect: {
    styleOverrides: { icon: { right: 12 }, select: { "&&": { paddingInlineEnd: 44 } } },
  },
  MuiAutocomplete: {
    styleOverrides: {
      paper: { borderRadius: 16, border: "1px solid var(--mui-palette-divider)" },
      listbox: { padding: 6 },
      option: { borderRadius: 11 },
    },
  },
  MuiMenu: {
    styleOverrides: {
      paper: {
        borderRadius: 16,
        border: "1px solid var(--mui-palette-divider)",
        boxShadow: "0 8px 30px rgb(0 0 0 / 12%)",
        backgroundImage: "none",
      },
      list: { padding: 6 },
    },
  },
  MuiMenuItem: {
    styleOverrides: {
      root: { borderRadius: 11, paddingInline: 14, fontSize: "0.9375rem", minHeight: 40 },
    },
  },
  MuiDialog: {
    styleOverrides: {
      paper: ({ ownerState }) => ({
        backgroundImage: "none",
        ...(!ownerState.fullScreen && { borderRadius: 24, boxShadow: "0 16px 48px rgb(0 0 0 / 22%)" }),
      }),
    },
  },
  MuiDialogTitle: { styleOverrides: { root: { fontSize: "1.375rem", lineHeight: 1.3, fontWeight: 700 } } },
  MuiDialogActions: { styleOverrides: { root: { padding: "12px 24px 20px", flexWrap: "wrap", rowGap: 8 } } },
  MuiChip: { styleOverrides: { root: { fontWeight: 500, fontSize: "0.875rem" } } },
  MuiAlert: { styleOverrides: { root: { borderRadius: 16, alignItems: "center" } } },
  MuiSnackbarContent: { styleOverrides: { root: { borderRadius: 18 } } },
  MuiTooltip: { styleOverrides: { tooltip: { borderRadius: 10, padding: "6px 10px", fontSize: "0.8125rem" } } },
  MuiListItemButton: { styleOverrides: { root: { borderRadius: 14 } } },
  MuiTableCell: { styleOverrides: { head: { fontWeight: 500, color: "var(--mui-palette-text-secondary)" } } },
  MuiTabs: { styleOverrides: { indicator: { display: "none" } } },
  MuiTab: {
    styleOverrides: {
      root: {
        minWidth: 0,
        minHeight: 40,
        borderRadius: 24,
        padding: "9px 16px",
        "&.Mui-selected": { backgroundColor: "var(--mui-palette-action-selected)" },
        "&:hover": { backgroundColor: "var(--mui-palette-action-hover)" },
      },
    },
  },
  MuiToggleButtonGroup: { styleOverrides: { root: { borderRadius: 18 } } },
  MuiToggleButton: { styleOverrides: { root: { borderRadius: 18, textTransform: "none" } } },
};
