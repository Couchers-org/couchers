import { useFeatureValue } from "@growthbook/growthbook-react";
import { styled, Typography } from "@mui/material";
import Badge from "features/badges/Badge";
import { useBadges } from "features/badges/hooks";
import { useTranslation } from "i18n";
import { DONATIONS } from "i18n/namespaces";
import { localizeUSD } from "i18n/numbers";
import { theme } from "theme";

import { PATRON_MIN_AMOUNT } from "./constants";

const StyledPatronNote = styled("div")(() => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1.5),
  "& .MuiChip-root": { margin: 0 },
}));

export default function PatronNote({ className }: { className?: string }) {
  const { t, i18n } = useTranslation(DONATIONS);
  const { badges } = useBadges();
  const showPatronBadge = useFeatureValue("show_patron_badge", false);

  if (!showPatronBadge) return null;

  return (
    <StyledPatronNote className={className}>
      {badges?.patron && <Badge badge={badges.patron} />}
      <Typography variant="body2">
        {t("patron_note2", { min_amount_with_currency: localizeUSD(PATRON_MIN_AMOUNT, i18n.language) })}
      </Typography>
    </StyledPatronNote>
  );
}
