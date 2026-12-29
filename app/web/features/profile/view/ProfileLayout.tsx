import { styled } from "@mui/material";

export const ProfileLayout = styled("div")(({ theme }) => ({
  maxWidth: "74.5rem",
  margin: "0 auto",
  width: "100%",
  minWidth: 0,
  padding: theme.spacing(1.5, 0),
  [theme.breakpoints.down("md")]: { "&:has([data-pinned=true])": { paddingBottom: theme.spacing(10) } },
  display: "grid",
  gridTemplateColumns: "minmax(0,1fr)",
  gap: theme.spacing(2),
  [theme.breakpoints.up("md")]: {
    gridTemplateColumns: "minmax(0, 1fr) clamp(19rem, 29vw, 21rem)",
    padding: theme.spacing(3, 0),
    gap: theme.spacing(6),
    alignItems: "start",
    "& > :first-of-type": {
      gridColumn: 2,
      gridRow: 1,
      position: "sticky",
      top: "calc(var(--nav-height, 4rem) + 24px)",
    },
  },
}));

export const ProfileForm = styled("div")(({ theme }) => ({
  borderRadius: 24,
  backgroundColor: "var(--mui-palette-background-paper)",
  border: "1px solid var(--mui-palette-divider)",
  marginBottom: theme.spacing(2),
  padding: theme.spacing(3),
  "& h1": { fontSize: "1.5rem", lineHeight: 1.3 },
  [theme.breakpoints.down("sm")]: { padding: theme.spacing(2) },
}));
