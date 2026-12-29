import { alpha, Button, styled, Typography } from "@mui/material";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { Trans, useTranslation } from "i18n";
import { YEAR_RECAP } from "i18n/namespaces";
import Link from "next/link";
import { useState } from "react";
import { COUCHERS_LOGO_PATHS, COUCHERS_LOGO_VIEWBOX } from "resources/couchersLogoPaths";
import { yearRecapRoute } from "routes";

import { POSTCARD_COLORS } from "./constants";
import { useHasYearRecap } from "./useYearRecap";

// a light teal tint, so it doesn't blend into the orange-tinted reminders below it
const StyledBanner = styled("div")(({ theme }) => ({
  borderRadius: theme.shape.borderRadius * 3,
  overflow: "hidden",
  backgroundColor: alpha(theme.palette.primary.main, 0.07),
  border: `1px solid ${alpha(theme.palette.primary.main, 0.25)}`,
}));

// runs across the whole top of the card, like a brand line
const StyledKicker = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
  paddingBlock: theme.spacing(1),
  paddingInline: theme.spacing(3),
  // same background as the rest of the card; the orange logo and text set it apart
  paddingBottom: 0,
  color: "var(--mui-palette-secondary-main)",
  fontWeight: 700,
  "& svg": { width: 22, height: 22, fill: "currentColor" },
  [theme.breakpoints.down("sm")]: {
    paddingInline: theme.spacing(2),
  },
}));

// the logo font only has the letters of "Couchers.org"
const StyledWordmark = styled("span")({
  fontFamily: "Mansalva, Ubuntu, sans-serif",
  fontWeight: 400,
  fontSize: "1.35em",
});

const StyledBody = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(3),
  padding: theme.spacing(3),
  // the heading sits right under the brand line
  paddingTop: theme.spacing(1),
  [theme.breakpoints.down("sm")]: {
    // stacked, so the postcard can stay big enough to read
    flexDirection: "column",
    alignItems: "stretch",
    padding: theme.spacing(2),
    paddingTop: theme.spacing(1),
    gap: theme.spacing(2),
  },
}));

const StyledText = styled("div")(({ theme }) => ({
  alignSelf: "flex-start",
  position: "relative",
  zIndex: 1,
  flex: 1,
  minWidth: 0,
  maxWidth: 420,
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: theme.spacing(1.5),
  [theme.breakpoints.down("sm")]: {
    maxWidth: "none",
    alignItems: "stretch",
  },
}));

// a postcard back with the Couchers logo as its stamp. It's artwork, so it uses fixed brand colours.
const StyledPostcard = styled("div")(({ theme }) => ({
  // sizes inside are relative to the postcard, so it scales on phones
  containerType: "inline-size",
  position: "relative",
  flexShrink: 0,
  width: 240,
  aspectRatio: "3 / 2",
  marginInlineStart: "auto",
  // up into the brand line's row, so it's centred on the whole box
  marginTop: theme.spacing(-2),
  borderRadius: 6,
  backgroundColor: POSTCARD_COLORS.paper,
  color: POSTCARD_COLORS.ink,
  boxShadow: theme.shadows[6],
  transform: "rotate(-4deg)",
  [theme.breakpoints.down("sm")]: {
    order: -1,
    width: 280,
    maxWidth: "100%",
    marginInline: "auto",
    // room for the tilt
    marginBlock: theme.spacing(1),
  },
}));

// the postcard's own padding in cqw would be measured against the window, not the postcard
const StyledSides = styled("div")({
  position: "absolute",
  inset: 0,
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  // both halves fill the postcard's height, so the dividing line runs top to bottom
  gridTemplateRows: "1fr",
  padding: "7cqw 6cqw",
});

const StyledGreeting = styled("div")({
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  // keeps the year clear of the dividing line
  marginInlineEnd: "6cqw",
  paddingInlineEnd: "4cqw",
  borderInlineEnd: `0.6cqw dashed ${POSTCARD_COLORS.lightTeal}`,
  color: POSTCARD_COLORS.deepTeal,
  fontSize: "6.5cqw",
  fontStyle: "italic",
  fontWeight: 500,
  lineHeight: 1.1,
  "& b": {
    display: "block",
    fontSize: "13cqw",
    fontStyle: "normal",
    fontWeight: 700,
    color: POSTCARD_COLORS.teal,
  },
});

const StyledBack = styled("div")({
  position: "relative",
  paddingInlineStart: "5cqw",
  // centred, just below the stamp
  paddingTop: "8cqw",
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  gap: "5cqw",
});

// in the postcard's top-right corner, like a real stamp
const StyledStamp = styled("div")(({ theme }) => ({
  position: "absolute",
  top: "5cqw",
  insetInlineEnd: "5cqw",
  width: "20cqw",
  aspectRatio: "4 / 5",
  display: "grid",
  placeItems: "center",
  backgroundColor: POSTCARD_COLORS.white,
  // a border, as WebKit can drop sides of a dotted outline on a rotated element
  border: `1.2cqw dotted ${POSTCARD_COLORS.teal}`,
  transform: "rotate(4deg)",
  "& svg": { width: "70%", height: "auto", fill: POSTCARD_COLORS.orange },
  [theme.breakpoints.up("sm")]: {
    width: "17cqw",
  },
}));

const StyledPostmark = styled("svg")(({ theme }) => ({
  position: "absolute",
  zIndex: 1,
  // to the left of the stamp, clear of both the stamp and the dividing line
  top: "9cqw",
  insetInlineEnd: "28cqw",
  width: "21cqw",
  color: POSTCARD_COLORS.deepTeal,
  opacity: 0.6,
  transform: "rotate(-12deg)",
  // next to the smaller desktop stamp
  [theme.breakpoints.up("sm")]: {
    insetInlineEnd: "25cqw",
  },
}));

const StyledAddressee = styled("div")({
  fontSize: "7.5cqw",
  fontStyle: "italic",
  fontWeight: 500,
  color: POSTCARD_COLORS.ink,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

function BrandPostcard({ year, name }: { year: number; name: string }) {
  const { t } = useTranslation(YEAR_RECAP);
  return (
    <StyledPostcard aria-hidden>
      <StyledPostmark viewBox="0 0 60 30">
        <circle cx="15" cy="15" r="13" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <text x="15" y="18" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor">
          {year}
        </text>
        <path
          d="M31 8 q5 -3 10 0 t10 0 t10 0 M31 15 q5 -3 10 0 t10 0 t10 0 M31 22 q5 -3 10 0 t10 0 t10 0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      </StyledPostmark>
      <StyledStamp>
        <svg viewBox={COUCHERS_LOGO_VIEWBOX}>
          {COUCHERS_LOGO_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </svg>
      </StyledStamp>
      <StyledSides>
        <StyledGreeting>
          <Trans i18nKey="yearRecap:dashboard_card.postcard_greeting" values={{ year }} components={{ year: <b /> }} />
        </StyledGreeting>
        <StyledBack>
          {name && <StyledAddressee>{t("dashboard_card.postcard_addressee", { name })}</StyledAddressee>}
        </StyledBack>
      </StyledSides>
    </StyledPostcard>
  );
}

/** Dashboard entry point to the year recap, while it's on */
export default function YearRecapDashboardCard() {
  const { t } = useTranslation(YEAR_RECAP);
  const hasRecap = useHasYearRecap();
  // a new URL each time, so the app opens a fresh recap screen instead of one a postcard link moved on from
  // TODO: quick fix. Remove once the app's WebEmbed steps a detail screen back when it leaves for a tab page
  const [openId, setOpenId] = useState(() => Date.now());
  const { data: user } = useCurrentUser();
  if (!hasRecap) return null;

  // just the first name, as on a postcard
  const firstName = user?.name.split(" ")[0] ?? "";

  // the recap covers the year it ends in, so the card doesn't need to load it
  const today = new Date();
  const year = today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear();

  return (
    <StyledBanner>
      <StyledKicker>
        <svg viewBox={COUCHERS_LOGO_VIEWBOX} aria-hidden>
          {COUCHERS_LOGO_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </svg>
        <Typography variant="body1" component="span" sx={{ fontWeight: 700 }}>
          <Trans i18nKey="yearRecap:dashboard_card.kicker" components={{ wordmark: <StyledWordmark /> }} />
        </Typography>
      </StyledKicker>
      <StyledBody>
        <StyledText>
          <Typography variant="h2">{t("dashboard_card.heading", { year })}</Typography>
          <Typography variant="body1" color="textSecondary">
            {t("dashboard_card.description")}
          </Typography>
          <Button
            variant="contained"
            component={Link}
            href={`${yearRecapRoute}?open=${openId}`}
            onClick={() => setOpenId(Date.now())}
          >
            {t("dashboard_card.open_button")}
          </Button>
        </StyledText>
        <BrandPostcard year={year} name={firstName} />
      </StyledBody>
    </StyledBanner>
  );
}
