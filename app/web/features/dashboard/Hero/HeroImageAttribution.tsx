import { Link as MuiLink, styled, Typography } from "@mui/material";
import { Trans } from "next-i18next";
import { theme } from "theme";

const StyledAttribution = styled(Typography)(() => ({
  position: "absolute",
  bottom: 8,
  right: 16,
  borderRadius: 12,
  zIndex: 1,
  background: "rgb(0 0 0 / 55%)",
  color: "var(--mui-palette-common-white)",
  "& a": { color: "inherit" },
  padding: theme.spacing(0, 1),
  opacity: 0.9,
  transition: `opacity ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
  "&:hover": {
    opacity: 1,
  },
}));

// photo URL: https://unsplash.com/phouiLink>tos/eOcyhe5-9sQ?
const authorUrl =
  "https://unsplash.com/@directormesut?utm_source=unsplash&utm_medium=referral&utm_content=creditCopyText";
const unsplashUrl = "https://unsplash.com/?utm_source=unsplash&utm_medium=referral&utm_content=creditCopyText";

export default function HeroImageAttribution() {
  return (
    <StyledAttribution variant="body2">
      <Trans
        i18nKey="dashboard:hero_image_attribution"
        components={{
          photographerLink: (
            <MuiLink href={authorUrl} variant="inherit" rel="noreferrer noopener" target="_blank" underline="hover" />
          ),
          unsplashLink: (
            <MuiLink href={unsplashUrl} variant="inherit" rel="noreferrer noopener" target="_blank" underline="hover" />
          ),
        }}
      />
    </StyledAttribution>
  );
}
