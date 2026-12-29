import { ArrowBack, ArrowForward, SvgIconComponent } from "@mui/icons-material";
import { Box, IconButton, styled, Typography } from "@mui/material";
import FeatureBadge, { FeatureBadgeVariant } from "components/FeatureBadge";
import { useTranslation } from "i18n";
import { DASHBOARD } from "i18n/namespaces";
import { ReactNode } from "react";

interface DashboardSectionHeaderProps {
  icon: SvgIconComponent;
  title: string;
  // shown as a badge next to the title when greater than zero
  count?: number;
  // extra content shown before the arrows, e.g. a "manage" link
  action?: ReactNode;
  // shows a Beta or New badge next to the title
  badge?: FeatureBadgeVariant;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
}

const Header = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: theme.spacing(1),
  marginBottom: theme.spacing(1),
  minHeight: 28,
}));

// one line of the title tall, so its content centres on the first line when the title wraps
const FirstLine = styled("span")({
  display: "inline-flex",
  alignItems: "center",
  height: "1lh",
  flexShrink: 0,
});

const TitleRow = styled("div")(({ theme }) => ({
  // title typography so 1lh matches the title's first line, keeping the icon level with it
  ...theme.typography.h2,
  display: "flex",
  alignItems: "flex-start",
  gap: theme.spacing(1),
  minWidth: 0,
}));

// the heading flows inline, so the Beta flag follows its last word even when it wraps
const TitleText = styled("span")({
  minWidth: 0,
});

const InlineFlag = styled("span")({
  display: "inline-block",
  verticalAlign: "middle",
  whiteSpace: "nowrap",
});

const Controls = styled("div")(({ theme }) => ({
  // title typography so 1lh matches the title's first line, keeping the arrows level with it
  ...theme.typography.h2,
  height: "1lh",
  display: "flex",
  alignItems: "center",
  gap: 4,
  // long translated titles must wrap rather than squash the arrows onto two lines
  flexShrink: 0,
}));

export default function DashboardSectionHeader({
  icon: Icon,
  title,
  count,
  action,
  badge,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
}: DashboardSectionHeaderProps) {
  const { t } = useTranslation([DASHBOARD]);

  return (
    <Header>
      <TitleRow>
        <FirstLine>
          <Icon sx={{ fontSize: 20, color: "var(--mui-palette-primary-main)" }} />
        </FirstLine>
        <TitleText>
          <Typography variant="h2" sx={{ display: "inline" }}>
            {title}
            {!!count && (
              <Box
                component="span"
                sx={{
                  display: "inline-block",
                  verticalAlign: "middle",
                  marginInlineStart: 1,
                  fontSize: 12,
                  fontWeight: 700,
                  color: "var(--mui-palette-text-secondary)",
                  background: "var(--mui-palette-grey-50)",
                  borderRadius: 999,
                  px: 1.125,
                  lineHeight: "20px",
                }}
              >
                {count}
              </Box>
            )}
          </Typography>
          {/* outside the heading, so its name stays just the title */}
          {badge && (
            <InlineFlag>
              <FeatureBadge variant={badge} />
            </InlineFlag>
          )}
        </TitleText>
      </TitleRow>
      <Controls>
        {action}
        {(hasPrevious || hasNext) && (
          <>
            <IconButton
              size="small"
              onClick={onPrevious}
              disabled={!hasPrevious}
              color={hasPrevious ? "primary" : "default"}
              aria-label={t("dashboard:prev_page_button_a11y")}
            >
              <ArrowBack fontSize="small" />
            </IconButton>
            <IconButton
              size="small"
              onClick={onNext}
              disabled={!hasNext}
              color={hasNext ? "primary" : "default"}
              aria-label={t("dashboard:next_page_button_a11y")}
            >
              <ArrowForward fontSize="small" />
            </IconButton>
          </>
        )}
      </Controls>
    </Header>
  );
}
