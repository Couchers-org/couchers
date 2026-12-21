import { styled } from "@mui/material";
import { useTranslation } from "i18n";
import { YEAR_RECAP } from "i18n/namespaces";
import { forwardRef, ReactNode } from "react";

import { POSTCARD_COLORS } from "./constants";

export type PostcardColor = "teal" | "deepTeal" | "orange" | "ink" | "paper";

const BACKGROUNDS: Record<PostcardColor, string> = {
  teal: POSTCARD_COLORS.teal,
  deepTeal: POSTCARD_COLORS.deepTeal,
  orange: POSTCARD_COLORS.orange,
  ink: POSTCARD_COLORS.ink,
  paper: POSTCARD_COLORS.paper,
};

const StyledPostcard = styled("div", { shouldForwardProp: (prop) => prop !== "color" })<{ color: PostcardColor }>(
  ({ color }) => ({
    // sizes inside use cqw so the postcard looks the same in the player and as a 1080px share image
    containerType: "inline-size",
    position: "relative",
    width: "100%",
    aspectRatio: "9 / 16",
    overflow: "hidden",
    backgroundColor: BACKGROUNDS[color],
    color: color === "paper" ? POSTCARD_COLORS.ink : POSTCARD_COLORS.white,
    fontFamily: "Ubuntu, sans-serif",
    lineHeight: 1.2,
  }),
);

const StyledContent = styled("div")({
  position: "absolute",
  inset: 0,
  // starts below the corner stamp, so text never runs under it
  padding: "32cqw 10cqw 9cqw",
  display: "flex",
  flexDirection: "column",
  gap: "4cqw",
});

const StyledStamp = styled("div")({
  position: "absolute",
  top: "6cqw",
  right: "6cqw",
  width: "17cqw",
  aspectRatio: "4 / 5",
  padding: "1.5cqw",
  backgroundColor: POSTCARD_COLORS.white,
  outline: `1.3cqw dotted currentColor`,
  outlineOffset: "-0.6cqw",
  transform: "rotate(4deg)",
});

const StyledStampInner = styled("div")({
  width: "100%",
  height: "100%",
  border: `0.5cqw solid ${POSTCARD_COLORS.orange}`,
  display: "grid",
  placeItems: "center",
  color: POSTCARD_COLORS.deepTeal,
  "& svg": { width: "70%", height: "auto" },
});

const StyledFooter = styled("div")({
  marginTop: "auto",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-end",
  fontSize: "3.6cqw",
  fontWeight: 500,
  opacity: 0.85,
});

export const Kicker = styled("div")({
  fontSize: "4.2cqw",
  fontWeight: 700,
  letterSpacing: "0.12em",
  textTransform: "uppercase",
  opacity: 0.85,
});

export const BigNumber = styled("div")({
  fontSize: "16cqw",
  fontWeight: 700,
  letterSpacing: "-0.02em",
  lineHeight: 0.95,
});

export const Heading = styled("div")({
  fontSize: "8cqw",
  fontWeight: 700,
  lineHeight: 1.05,
  textWrap: "balance",
});

export const Body = styled("div")({
  fontSize: "5cqw",
  lineHeight: 1.3,
});

export const Tagline = styled("div")({
  fontSize: "6.5cqw",
  fontStyle: "italic",
  fontWeight: 500,
  lineHeight: 1.15,
});

export const StatList = styled("div")({
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  gap: "1.5cqw 4cqw",
  // each number sits level with the middle of its text
  alignItems: "center",
  "& b": { fontSize: "10cqw", lineHeight: 1 },
  "& span": { fontSize: "4.6cqw" },
});

export const Chips = styled("div")({
  display: "flex",
  flexWrap: "wrap",
  gap: "2cqw",
});

export const Chip = styled("span")({
  borderRadius: 999,
  padding: "1.4cqw 3.4cqw",
  fontSize: "4.2cqw",
  fontWeight: 500,
  backgroundColor: "rgba(255, 255, 255, 0.18)",
  border: "0.4cqw solid rgba(255, 255, 255, 0.5)",
});

interface PostcardProps {
  color: PostcardColor;
  stamp: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

/** The frame every postcard shares: background, a stamp in the corner and the @couchersorg footer */
const Postcard = forwardRef<HTMLDivElement, PostcardProps>(function Postcard({ color, stamp, children, footer }, ref) {
  const { t } = useTranslation(YEAR_RECAP);
  return (
    <StyledPostcard ref={ref} color={color}>
      <StyledStamp
        aria-hidden
        sx={{ color: BACKGROUNDS[color] === POSTCARD_COLORS.paper ? POSTCARD_COLORS.teal : BACKGROUNDS[color] }}
      >
        <StyledStampInner>{stamp}</StyledStampInner>
      </StyledStamp>
      <StyledContent>
        {children}
        <StyledFooter>
          <span>{footer ?? t("postcard.footer_website_label")}</span>
          <span>{t("postcard.footer_social_handle_label")}</span>
        </StyledFooter>
      </StyledContent>
    </StyledPostcard>
  );
});

export default Postcard;
