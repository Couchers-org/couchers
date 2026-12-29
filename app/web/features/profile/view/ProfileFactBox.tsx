import { styled } from "@mui/material";

/** A light grey box for facts about someone, e.g. their details or hosting preferences. */
export const ProfileFactBox = styled("section")({
  backgroundColor: "var(--mui-palette-grey-50)",
  border: "1px solid var(--mui-palette-grey-200)",
  borderRadius: 8,
  overflow: "hidden",
});

/** The small grey title bar at the top of a fact box. */
export const ProfileFactBoxTitle = styled("h3")(({ theme }) => ({
  margin: 0,
  padding: theme.spacing(0.75, 1.5),
  borderBottom: "1px solid var(--mui-palette-grey-200)",
  fontSize: "0.8125rem", // 13px
  fontWeight: 700,
  color: "var(--mui-palette-text-secondary)",
}));

/** The rows of a fact box, separated by dotted lines. */
export const ProfileFactRows = styled("dl")(({ theme }) => ({
  margin: 0,
  padding: theme.spacing(0.25, 1.5, 0.5),
  "& > div": {
    padding: theme.spacing(0.625, 0),
    borderBottom: "1px dotted var(--mui-palette-grey-100)",
    fontSize: "0.8125rem", // 13px
    lineHeight: 1.4,
  },
  "& > div:last-of-type": { borderBottom: "none" },
  "& dd": { margin: 0, minWidth: 0 },
}));
