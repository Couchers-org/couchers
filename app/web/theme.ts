import type {} from "@mui/lab/themeAugmentation";
import { alpha, createTheme } from "@mui/material";
import { ThemeOptions } from "@mui/material/styles";
import { createBreakpoints } from "@mui/system";
import { Accent, accents, surfaceComponents } from "appearance";

const breakpoints = createBreakpoints({});
const spacing = (factor: number) => `${0.5 * factor}rem`;
const borderRadius = 4;
const navBarHeightXs = 3.5; //rem
const navBarHeightSmUp = 4; //rem

declare module "@mui/material/styles" {
  interface Shape {
    borderRadius: number;
    navPaddingSmUp: string;
    navPaddingXs: string;
  }

  interface Theme {
    shape: Shape;
  }

  interface ThemeOptions {
    shape?: Partial<Shape>;
  }
}

export function createAppTheme(accent: Accent) {
  const [light, dark] = accents[accent];
  const themeOptions: ThemeOptions = {
    cssVariables: {
      colorSchemeSelector: "data-mui-color-scheme",
    },
    colorSchemes: {
      dark: {
        palette: {
          background: {
            default: "#161719",
            paper: "#202124",
          },
          primary: {
            main: dark,
            contrastText: "#17181a",
          },
          secondary: {
            main: "#e47701",
            light: "#ffad52",
            dark: "#e47701",
          },
          text: {
            primary: "#ececee",
            secondary: "#bbbcc3",
          },
          divider: "rgba(255, 255, 255, 0.12)",
          grey: {
            50: "#2a2e32",
            100: "#2b2c30",
            200: "#303236",
            300: "#555860",
            500: "#8a8f94",
            600: "#b0b5ba",
            900: "#1a1d20",
          },
          action: {
            active: "#fff",
            hover: "rgba(255, 255, 255, 0.08)",
            selected: alpha(dark, 0.16),
            disabled: "rgba(255, 255, 255, 0.3)",
            disabledBackground: "rgba(255, 255, 255, 0.12)",
          },
        },
      },
    },
    components: {
      ...surfaceComponents,
      MuiAppBar: {
        defaultProps: {
          elevation: 0,
        },
      },
      MuiCssBaseline: {
        styleOverrides: {
          a: {
            textDecoration: "none",
            color: "inherit",
          },
        },
      },
      MuiFormLabel: {
        styleOverrides: {
          root: {
            "&.Mui-focused": { color: "inherit" },
          },
        },
      },
      MuiInputBase: {
        styleOverrides: {
          root: {
            // Target autofill on the input element with high specificity
            "& input:-webkit-autofill": {
              WebkitBoxShadow: "0 0 0 1000px var(--mui-palette-background-paper) inset !important",
              WebkitTextFillColor: "var(--mui-palette-text-primary)",
              caretColor: "var(--mui-palette-text-primary)",
              borderRadius: "inherit",
              transition: "background-color 5000s ease-in-out 0s, color 5000s ease-in-out 0s",
            },
            "& input:-webkit-autofill:hover": {
              WebkitBoxShadow: "0 0 0 1000px var(--mui-palette-background-paper) inset !important",
              WebkitTextFillColor: "var(--mui-palette-text-primary)",
              caretColor: "var(--mui-palette-text-primary)",
            },
            "& input:-webkit-autofill:focus": {
              WebkitBoxShadow: "0 0 0 1000px var(--mui-palette-background-paper) inset !important",
              WebkitTextFillColor: "var(--mui-palette-text-primary)",
              caretColor: "var(--mui-palette-text-primary)",
            },
            "& input:-webkit-autofill:active": {
              WebkitBoxShadow: "0 0 0 1000px var(--mui-palette-background-paper) inset !important",
              WebkitTextFillColor: "var(--mui-palette-text-primary)",
              caretColor: "var(--mui-palette-text-primary)",
            },
          },
          input: {
            fontSize: "1rem",
          },
        },
      },
      MuiTabPanel: {
        styleOverrides: {
          root: {
            padding: 0,
            paddingTop: spacing(1),
          },
        },
      },
    },
    palette: {
      background: {
        default: "#fafaf9",
        paper: "#fff",
      },
      divider: "#e1e2e4",
      action: { selected: alpha(light, 0.1) },
      common: {
        black: "#202124",
        white: "#fcfcfc",
      },
      error: {
        main: "#b3261e",
      },
      primary: {
        main: light,
        contrastText: "#fff",
      },
      secondary: {
        dark: "#fe5e01",
        light: "#fe982a",
        main: "#e47701",
      },
      success: {
        main: "#187456",
      },
      grey: {
        50: "#f3f3f3",
        100: "#f2f2f1",
        200: "#e7e8e9",
        600: "#767676",
      },
      text: {
        primary: "#202124",
        secondary: "#555962",
      },
    },
    shape: {
      borderRadius,
      navPaddingSmUp: `${navBarHeightSmUp}rem`,
      navPaddingXs: `${navBarHeightXs}rem`,
    },
    spacing: spacing,
    typography: {
      allVariants: {
        lineHeight: 1.5,
      },
      body1: {
        fontSize: "1rem", //16px
      },
      body2: {
        fontSize: "0.875rem",
      },
      button: {
        fontSize: "0.875rem", //14px
        textTransform: "none", //don't capitalize
      },
      caption: {
        fontSize: "0.75rem",
      },
      fontFamily: "Ubuntu, sans-serif",
      h1: {
        fontSize: "1.625rem",
        letterSpacing: "-0.025em",
        fontWeight: "bold",
        [breakpoints.up("md")]: {
          fontSize: "2rem",
        },
      },
      h2: {
        fontSize: "1.1875rem",
        letterSpacing: "-0.02em",
        fontWeight: "bold",
        [breakpoints.up("md")]: {
          fontSize: "1.25rem", //20px
        },
      },
      h3: {
        fontSize: "0.875rem", //14px
        fontWeight: "bold",
        [breakpoints.up("md")]: {
          fontSize: "1rem", //16px
        },
      },
      h4: {
        fontSize: "0.75rem", //12px
        fontWeight: "bold",
        [breakpoints.up("md")]: {
          fontSize: "0.875rem", //14px
        },
      },
      h5: {
        fontSize: "0.75rem", //12px
        fontWeight: "bold",
        [breakpoints.up("md")]: {
          fontSize: "0.875rem", //14px
        },
      },
      h6: {
        fontSize: "0.75rem", //12px
        fontWeight: "bold",
        [breakpoints.up("md")]: {
          fontSize: "0.875rem", //14px
        },
      },
      overline: {
        fontSize: "0.875rem", //14px
        fontStyle: "italic",
        [breakpoints.up("md")]: {
          fontSize: "1rem", //14px
        },
      },
      subtitle1: {
        fontSize: "1rem", //16px
      },
    },
  };

  return createTheme(themeOptions);
}

export const theme = createAppTheme("berry");
