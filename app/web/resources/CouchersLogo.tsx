import { styled, SvgIcon } from "@mui/material";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";
import Link from "next/link";
import { useEffect, useState } from "react";
import { baseRoute, dashboardRoute } from "routes";

import { COUCHERS_LOGO_PATHS, COUCHERS_LOGO_VIEWBOX } from "./couchersLogoPaths";

const Logo = styled(SvgIcon)(({ theme }) => ({
  fill: "currentColor",
  height: theme.typography.pxToRem(34),
  width: theme.typography.pxToRem(34),
  display: "flex",
  position: "relative",
}));

const Brand = styled(Link)(({ theme }) => ({
  display: "inline-flex",
  alignItems: "center",
  gap: theme.spacing(0.75),
  color: "var(--mui-palette-secondary-main)",
  fontSize: "1.25rem",
  fontWeight: 700,
  letterSpacing: "-0.04em",
  "& span": {
    [theme.breakpoints.between("md", "lg")]: { display: "none" },
    "@media(max-width:360px)": { display: "none" },
  },
}));
interface CouchersLogoProps {
  className?: string;
  isLoggedIn?: boolean;
}

export default function CouchersLogo({ className, isLoggedIn }: CouchersLogoProps) {
  const { t } = useTranslation(GLOBAL);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // During SSR and before hydration, always use baseRoute to prevent mismatch
  const href = isMounted ? (isLoggedIn ? dashboardRoute : baseRoute) : baseRoute;

  return (
    <Brand href={href} aria-label={t("couchers")}>
      <Logo className={className} xmlns="http://www.w3.org/2000/svg" viewBox={COUCHERS_LOGO_VIEWBOX}>
        <g>
          {COUCHERS_LOGO_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      </Logo>
      <span>{t("brand_name")}</span>
    </Brand>
  );
}
