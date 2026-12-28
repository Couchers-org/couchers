import { useFeatureValue } from "@growthbook/growthbook-react";
import { styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import StyledLink from "components/StyledLink";
import Badge from "features/badges/Badge";
import { useBadges } from "features/badges/hooks";
import { useTranslation } from "i18n";
import { PUBLIC_TRIPS } from "i18n/namespaces";
import { donationsRoute } from "routes";

const TitleRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: theme.spacing(1),
  // a compact chip so it sits in the line of text
  "& .MuiChip-root": { margin: 0, height: 20, fontSize: theme.typography.caption.fontSize },
  "& .MuiChip-label": { paddingInline: theme.spacing(1) },
}));

/** Tells people who can't post yet (patrons get early access) that posting opens to everyone soon */
export default function PublicTripsPostingNotice({ centered = false }: { centered?: boolean }) {
  const { t } = useTranslation([PUBLIC_TRIPS]);
  const canPost = useFeatureValue("public_trips_posting_enabled", false);
  const showPatronBadge = useFeatureValue("show_patron_badge", false);
  const { badges } = useBadges();

  if (canPost) return null;

  const patronBadge = showPatronBadge ? badges?.patron : undefined;

  return (
    // sized to its text so it doesn't leave a wide empty band on desktop
    // the Patron badge takes the info icon's place
    <Alert
      severity="info"
      icon={patronBadge ? false : undefined}
      sx={{ width: "fit-content", maxWidth: 600, marginInline: centered ? "auto" : undefined }}
    >
      <TitleRow>
        {patronBadge && <Badge badge={patronBadge} />}
        <Typography variant="body2" sx={{ fontWeight: 700 }}>
          {t("publicTrips:posting.opens_title")}
        </Typography>
      </TitleRow>
      <Typography variant="body2">{t("publicTrips:posting.opens_description")}</Typography>
      <StyledLink href={donationsRoute} variant="body2">
        {t("publicTrips:posting.patron_link")}
      </StyledLink>
    </Alert>
  );
}
