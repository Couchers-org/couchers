import { styled } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useTranslation } from "i18n";
import { DASHBOARD } from "i18n/namespaces";
import { Temporal } from "temporal-polyfill";
import { LocalDateRange, localDateRangeEndInstant, localDateRangeStartInstant } from "utils/date";

export type WhenHappening = "future" | "soon" | "now" | "past";

/** How long before the start of the period do we report it as happening "soon". */
const SOON_DURATION = Temporal.Duration.from({ hours: 48 });

/**
 * Classifies whether a date range (e.g. a stay or trip) is in the future, soon, now, or past relative to the current time.
 * Avoid "today" because it's ambiguous across timezones.
 */
export function classifyWhenHappening(range: LocalDateRange): WhenHappening {
  const now = Temporal.Now.instant();
  const start = localDateRangeStartInstant(range);
  const end = localDateRangeEndInstant(range);

  if (Temporal.Instant.compare(now, end) >= 0) return "past";
  if (Temporal.Instant.compare(now, start) >= 0) return "now";
  if (Temporal.Instant.compare(start, now.add(SOON_DURATION)) <= 0) return "soon";
  return "future";
}

const StyledPill = styled("span")(({ theme }) => ({
  fontSize: 11,
  fontWeight: 700,
  borderRadius: 999,
  padding: "2px 8px",
  whiteSpace: "nowrap",
  flexShrink: 0,
  marginLeft: "auto",
  background: alpha(theme.palette.secondary.main, 0.12),
  color: "var(--mui-palette-secondary-dark)",
}));

/** A pill saying whether a date range is happening "now" or "soon". Renders nothing otherwise. */
export default function WhenHappeningPill({ dates }: { dates: LocalDateRange }) {
  const { t } = useTranslation([DASHBOARD]);
  const whenHappening = classifyWhenHappening(dates);
  const text =
    whenHappening === "now"
      ? t("dashboard:happening_now_pill")
      : whenHappening === "soon"
        ? t("dashboard:happening_soon_pill")
        : null;

  if (!text) return null;
  return <StyledPill>{text}</StyledPill>;
}
