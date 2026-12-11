import { styled } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { useTranslation } from "i18n";
import { DASHBOARD } from "i18n/namespaces";
import { ZonedDateRange } from "utils/date";

import { classifyWhenHappening } from "./WhenHappening";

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
export default function WhenHappeningPill({ dates }: { dates: ZonedDateRange }) {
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
