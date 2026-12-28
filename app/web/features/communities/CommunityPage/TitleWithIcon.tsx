import { styled, Typography } from "@mui/material";
import FeatureBadge, { FeatureBadgeVariant } from "components/FeatureBadge";
import { ReactNode } from "react";
import { theme } from "theme";

const StyledWrapper = styled("div")(() => ({
  alignItems: "center",
  display: "flex",
}));

// the heading flows inline, so the badge follows its last word even when it wraps
const StyledTitle = styled("span")({
  minWidth: 0,
  marginInlineStart: theme.spacing(1),
});

const StyledText = styled(Typography)({
  margin: 0,
  display: "inline",
});

const InlineFlag = styled("span")({
  display: "inline-block",
  verticalAlign: "middle",
  whiteSpace: "nowrap",
});

interface TitleWithIconProps {
  icon: ReactNode;
  children: string;
  variant?: "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  // shows a Beta or New badge beside the title, outside the heading so its name stays just the title
  badge?: FeatureBadgeVariant;
}

export default function TitleWithIcon({ icon, children, variant = "h1", badge }: TitleWithIconProps) {
  return (
    <StyledWrapper>
      {icon}
      <StyledTitle>
        <StyledText variant={variant}>{children}</StyledText>
        {/* outside the heading, so its name stays just the title */}
        {badge && (
          <InlineFlag>
            <FeatureBadge variant={badge} />
          </InlineFlag>
        )}
      </StyledTitle>
    </StyledWrapper>
  );
}
