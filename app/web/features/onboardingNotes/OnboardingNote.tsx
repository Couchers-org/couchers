import { ArrowForward, SvgIconComponent } from "@mui/icons-material";
import { Box, Button, styled, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import FeatureBadge from "components/FeatureBadge";
import IconButton from "components/IconButton";
import { CloseIcon } from "components/Icons";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";
import Link from "next/link";
import { ReactNode } from "react";

interface OnboardingNoteProps {
  icon: SvgIconComponent;
  title: ReactNode;
  body: ReactNode;
  isNew?: boolean;
  action?: { label: ReactNode; href: string; onClick?: () => void };
  onDismiss: () => void;
}

const StyledNote = styled("aside")(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(1.5),
  padding: theme.spacing(2),
  paddingRight: theme.spacing(6),
  position: "relative",
  borderRadius: theme.shape.borderRadius * 3,
  backgroundColor: alpha(theme.palette.primary.main, 0.08),
  border: `1px solid ${alpha(theme.palette.primary.main, 0.3)}`,
}));

const StyledIconCircle = styled("div")(({ theme }) => ({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: theme.spacing(5),
  height: theme.spacing(5),
  borderRadius: "50%",
  backgroundColor: alpha(theme.palette.primary.main, 0.16),
  color: "var(--mui-palette-primary-main)",
}));

const StyledCloseButton = styled(IconButton)(({ theme }) => ({
  position: "absolute",
  top: theme.spacing(1),
  right: theme.spacing(1),
}));

export default function OnboardingNote({ icon: Icon, title, body, isNew, action, onDismiss }: OnboardingNoteProps) {
  const { t } = useTranslation(GLOBAL);

  return (
    <StyledNote>
      <StyledIconCircle aria-hidden>
        <Icon />
      </StyledIconCircle>
      <Box sx={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column" }}>
        <Box sx={{ display: "flex", alignItems: "center", rowGap: 1, flexWrap: "wrap" }}>
          <Typography variant="h3" component="h2">
            {title}
          </Typography>
          {isNew && <FeatureBadge variant="new" />}
        </Box>
        <Typography variant="body1" sx={{ marginTop: 0.5 }}>
          {body}
        </Typography>
        {action && (
          <Button
            component={Link}
            href={action.href}
            onClick={action.onClick}
            size="small"
            endIcon={<ArrowForward />}
            sx={{ marginTop: 1, alignSelf: "flex-end", marginRight: -4 }}
          >
            {action.label}
          </Button>
        )}
      </Box>
      <StyledCloseButton aria-label={t("global:onboarding_notes.dismiss_button_a11y")} onClick={onDismiss} size="small">
        <CloseIcon fontSize="small" />
      </StyledCloseButton>
    </StyledNote>
  );
}
