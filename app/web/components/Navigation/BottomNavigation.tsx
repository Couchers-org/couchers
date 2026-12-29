import { BottomNavigation as MuiBottomNavigation, BottomNavigationAction, Paper, styled } from "@mui/material";
import { CalendarIcon, ChatBubbleIcon, GuestsIcon, HomeIcon, SearchIcon } from "components/Icons";
import { GLOBAL } from "i18n/namespaces";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next";
import { useMemo } from "react";
import { communitiesRoute, dashboardRoute, eventsRoute, messagesRoute, searchRoute } from "routes";

import { BOTTOM_NAV_BASE_HEIGHT } from "./constants";

const StyledPaper = styled(Paper)(() => ({
  position: "fixed",
  bottom: "var(--cookie-banner-height, 0px)",
  left: 0,
  right: 0,
  zIndex: 1100,
  borderTop: "1px solid var(--mui-palette-divider)",
  boxShadow: "none",
}));

const StyledBottomNavigation = styled(MuiBottomNavigation)(({ theme }) => ({
  // the height must account for the safe area (e.g. iOS notch) + MUI base height
  height: `calc(${BOTTOM_NAV_BASE_HEIGHT}px + env(safe-area-inset-bottom, 0px))`,
  paddingBottom: "env(safe-area-inset-bottom, 0px)",
  "& .MuiBottomNavigationAction-root": {
    minWidth: 0,
    padding: theme.spacing(1, 0),
  },
  "& .MuiBottomNavigationAction-root.Mui-selected svg": {
    borderRadius: 20,
    boxSizing: "content-box",
    padding: theme.spacing(0.25, 1.5),
    backgroundColor: "var(--mui-palette-action-selected)",
  },
  "& .MuiBottomNavigationAction-label": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    maxWidth: "100%",
    fontSize: "0.6875rem",
    paddingTop: theme.spacing(0.25),
    "&.Mui-selected": {
      fontSize: "0.6875rem",
    },
  },
}));

export default function BottomNavigation() {
  const router = useRouter();
  const { t } = useTranslation(GLOBAL);

  // Strip locale prefix from pathname to determine current route
  const currentRoute = useMemo(() => {
    // Remove locale prefix (e.g., /en/, /es/, etc.) from pathname
    const pathWithoutLocale = router.pathname.replace(/^\/[a-z]{2}(-[A-Z][a-z]+)?\//, "/");

    if (pathWithoutLocale.startsWith("/messages")) return messagesRoute;
    if (pathWithoutLocale.startsWith("/communities") || pathWithoutLocale.startsWith("/community/"))
      return communitiesRoute;
    if (pathWithoutLocale.startsWith("/search")) return searchRoute;
    if (pathWithoutLocale.startsWith("/events")) return eventsRoute;
    return pathWithoutLocale === dashboardRoute ? dashboardRoute : false;
  }, [router.pathname]);

  const handleNavigation = (route: string) => {
    router.push(route);
  };

  return (
    <StyledPaper elevation={3}>
      <StyledBottomNavigation value={currentRoute} showLabels>
        <BottomNavigationAction
          label={t("nav.home")}
          value={dashboardRoute}
          icon={<HomeIcon />}
          onClick={() => handleNavigation(dashboardRoute)}
        />
        <BottomNavigationAction
          label={t("nav.map_search")}
          value={searchRoute}
          icon={<SearchIcon />}
          onClick={() => handleNavigation(searchRoute)}
        />
        <BottomNavigationAction
          label={t("nav.messages")}
          value={messagesRoute}
          icon={<ChatBubbleIcon />}
          onClick={() => handleNavigation(messagesRoute)}
        />
        <BottomNavigationAction
          label={t("nav.events")}
          value={eventsRoute}
          icon={<CalendarIcon />}
          onClick={() => handleNavigation(eventsRoute)}
        />
        <BottomNavigationAction
          label={t("nav.communities")}
          value={communitiesRoute}
          icon={<GuestsIcon />}
          onClick={() => handleNavigation(communitiesRoute)}
        />
      </StyledBottomNavigation>
    </StyledPaper>
  );
}
