import { styled, Typography } from "@mui/material";
import BetaFlag from "components/BetaFlag";
import { ReactNode } from "react";
import { theme } from "theme";

const StyledWrapper = styled("div")(() => ({
  alignItems: "center",
  display: "flex",
}));

const StyledText = styled(Typography)(() => ({
  margin: 0,
  marginInlineStart: theme.spacing(1),
}));

interface TitleWithIconProps {
  icon: ReactNode;
  children: string;
  variant?: "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  // shows the Beta flag beside the title, outside the heading so its name stays just the title
  isBeta?: boolean;
}

export default function TitleWithIcon({ icon, children, variant = "h1", isBeta = false }: TitleWithIconProps) {
  return (
    <StyledWrapper>
      {icon}
      <StyledText variant={variant}>{children}</StyledText>
      {isBeta && <BetaFlag />}
    </StyledWrapper>
  );
}
