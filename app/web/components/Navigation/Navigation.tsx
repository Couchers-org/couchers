import { useFeatureValue } from "@growthbook/growthbook-react";
import {
  AutoAwesomeRounded,
  FavoriteBorderRounded,
  HelpOutlineRounded,
  LogoutRounded,
  PersonAddAltOutlined,
  PersonOutlineRounded,
  SettingsOutlined,
  StorefrontOutlined,
  VerifiedOutlined,
} from "@mui/icons-material";
import {
  AppBar,
  Box,
  Drawer,
  IconButton,
  keyframes,
  List,
  ListItem,
  styled,
  Toolbar,
  useMediaQuery,
} from "@mui/material";
import Button from "components/Button";
import { GlobalMessage } from "components/GlobalMessage";
import { CloseIcon, GlobeIcon, GuestsIcon, MenuIcon, PlaneIcon } from "components/Icons";
import ExternalNavButton from "components/Navigation/ExternalNavButton";
import { useAuthContext } from "features/auth/AuthProvider";
import { DonationBanner } from "features/donations/DonationBanner";
import { useShowDonations } from "features/donations/useShowDonations";
import LanguagePickerSelect from "features/translate/LanguagePickerSelect";
import useNotifications from "features/useNotifications";
import { YEAR_RECAP_FLAG } from "features/yearRecap/constants";
import { useHasYearRecap } from "features/yearRecap/useYearRecap";
import { GLOBAL } from "i18n/namespaces";
import { TFunction } from "i18next";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next";
import React, { useEffect, useMemo, useState } from "react";
import CouchersLogo from "resources/CouchersLogo";
import {
  blogRoute,
  communitiesRoute,
  connectionsRoute,
  dashboardRoute,
  donationsRoute,
  eventsRoute,
  helpCenterURL,
  inviteCodesRoute,
  loginRoute,
  logoutRoute,
  messagesRoute,
  missionRoute,
  myPublicTripsRoute,
  planRoute,
  routeToProfile,
  searchRoute,
  settingsRoute,
  shopURL,
  signupRoute,
  verificationRoute,
  volunteerRoute,
  yearRecapRoute,
} from "routes";
import { theme } from "theme";
import { useIsNativeEmbed } from "utils/nativeLink";

import BottomNavigation from "./BottomNavigation";
import DarkModeToggle from "./DarkModeToggle";
import LoggedInMenu, { LoggedInMenuItem } from "./LoggedInMenu";
import NavButton from "./NavButton";
import ReportButton from "./ReportButton";
import ReportDialog from "./ReportDialog";

interface MenuItemProps {
  name: string;
  route: string;
  notificationCount?: number;
  externalLink?: boolean;
  hasBottomDivider?: boolean;
}

type PingData = ReturnType<typeof useNotifications>["data"];

const twinkle = keyframes`
  0% { transform: scale(0.8) rotate(0deg); }
  50% { transform: scale(1.15) rotate(15deg); }
  100% { transform: scale(1) rotate(0deg); }
`;

// twinkles once each time the menu opens, after the menu's own opening transition
const TwinklingSparkle = styled(AutoAwesomeRounded)({
  animation: `${twinkle} 600ms ease-out 200ms both`,
  "@media (prefers-reduced-motion: reduce)": { animation: "none" },
});

// shown on mobile/small screens
const loggedInDrawerMenu = (t: TFunction<"global", undefined>, pingData: PingData): Array<MenuItemProps> => [
  {
    name: t("nav.messages"),
    route: messagesRoute,
    notificationCount:
      (pingData?.unseenMessageCount ?? 0) +
      (pingData?.unseenReceivedHostRequestCount ?? 0) +
      (pingData?.unseenSentHostRequestCount ?? 0),
  },
  {
    name: t("nav.map_search"),
    route: searchRoute,
  },
  {
    name: t("nav.events"),
    route: eventsRoute,
  },
  {
    name: t("nav.communities"),
    route: communitiesRoute,
  },
];

// shown on desktop and big screens on top of the screen
const loggedInNavMenu = (t: TFunction<"global", undefined>, pingData: PingData): Array<MenuItemProps> => [
  { name: t("nav.home"), route: dashboardRoute },
  {
    name: t("nav.map_search"),
    route: searchRoute,
  },
  {
    name: t("nav.messages"),
    route: messagesRoute,
    notificationCount:
      (pingData?.unseenMessageCount ?? 0) +
      (pingData?.unseenReceivedHostRequestCount ?? 0) +
      (pingData?.unseenSentHostRequestCount ?? 0),
  },
  {
    name: t("nav.events"),
    route: eventsRoute,
  },
  {
    name: t("nav.communities"),
    route: communitiesRoute,
  },
];

const loggedOutNavMenu = (t: TFunction<"global", undefined>): Array<MenuItemProps> => [
  {
    name: t("nav.blog"),
    route: blogRoute,
  },
  {
    name: t("nav.our_plan"),
    route: planRoute,
  },
  {
    name: t("nav.mission"),
    route: missionRoute,
  },
];

const loggedOutDrawerMenu = (t: TFunction<"global", undefined>): Array<MenuItemProps> => [
  {
    name: t("nav.blog"),
    route: blogRoute,
  },
  {
    name: t("nav.our_plan"),
    route: planRoute,
  },
  {
    name: t("nav.mission"),
    route: missionRoute,
  },
];

// the profile menu in the top right when logged in, full screen on mobile
const loggedInMenuDropDown = (
  t: TFunction<"global", undefined>,
  showDonations: boolean,
  showYearRecap: boolean,
  showPublicTrips: boolean,
): Array<LoggedInMenuItem> => [
  {
    type: "link",
    name: t("nav.profile"),
    icon: <PersonOutlineRounded fontSize="small" />,
    route: routeToProfile(),
    hasBottomDivider: !showYearRecap,
  },
  ...(showYearRecap
    ? [
        {
          type: "link" as const,
          name: t("nav.year_recap"),
          route: yearRecapRoute,
          // a new URL each time, so the app opens a fresh recap screen instead of one a postcard link moved on from
          // TODO: quick fix. Remove once the app's WebEmbed steps a detail screen back when it leaves for a tab page
          getRoute: () => `${yearRecapRoute}?open=${Date.now()}`,
          icon: <TwinklingSparkle fontSize="small" />,
          color: "var(--mui-palette-secondary-main)",
          hasBottomDivider: true,
        },
      ]
    : []),
  {
    type: "link",
    name: t("nav.connections"),
    route: connectionsRoute,
    icon: <GuestsIcon fontSize="small" />,
  },
  ...(showPublicTrips
    ? [
        {
          type: "link" as const,
          name: t("nav.public_trips"),
          route: myPublicTripsRoute,
          icon: <PlaneIcon fontSize="small" />,
        },
      ]
    : []),
  {
    type: "link",
    name: t("nav.account_settings"),
    icon: <SettingsOutlined fontSize="small" />,
    route: settingsRoute,
  },
  {
    type: "link",
    name: t("nav.invite_members"),
    icon: <PersonAddAltOutlined fontSize="small" />,
    route: inviteCodesRoute,
  },
  {
    type: "link",
    name: t("nav.user_menu_verification_link"),
    icon: <VerifiedOutlined fontSize="small" />,
    route: verificationRoute,
    hasBottomDivider: true,
  },
  {
    type: "link",
    name: t("nav.help_center"),
    icon: <HelpOutlineRounded fontSize="small" />,
    route: helpCenterURL,
    externalLink: true,
  },
  ...(showDonations
    ? [
        {
          type: "link" as const,
          name: t("nav.donate"),
          icon: <FavoriteBorderRounded fontSize="small" />,
          route: donationsRoute,
        },
      ]
    : []),
  {
    type: "link",
    name: t("nav.volunteer"),
    icon: <GlobeIcon fontSize="small" />,
    route: volunteerRoute,
  },
  {
    type: "dialog",
    name: t("report.label"),
    dialogComponent: ReportDialog,
    dialogLabel: t("report.label"),
  },
  {
    type: "link",
    name: t("nav.merch_shop"),
    icon: <StorefrontOutlined fontSize="small" />,
    route: shopURL,
    externalLink: true,
    hasBottomDivider: true,
  },
  {
    type: "link",
    name: t("nav.log_out"),
    icon: <LogoutRounded fontSize="small" />,
    route: logoutRoute,
  },
];

const drawerWidth = 240;

const StyledAppBar = styled(AppBar)(() => ({
  backgroundColor: "var(--mui-palette-background-default)",
  bottom: "auto",
  top: 0,
  boxShadow: "none",
}));

const StyledFlexbox = styled("nav")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  minWidth: 0,
  marginInline: "auto",
  padding: theme.spacing(0.5),
  gap: theme.spacing(0.25),
  backgroundColor: "var(--mui-palette-background-paper)",
  border: "1px solid var(--mui-palette-divider)",
  boxShadow: "0 2px 8px rgb(0 0 0 / 4%)",
  borderRadius: 999,
  "& a": { minWidth: 0, alignItems: "center", justifyContent: "center", borderRadius: 999, minHeight: 36 },
  "& a:hover": { backgroundColor: "var(--mui-palette-action-hover)" },
  "& .MuiTypography-root": { fontSize: "0.9rem", lineHeight: 1.3, fontWeight: 500 },
  "& .MuiBadge-root": { minWidth: 0, alignItems: "center", gap: theme.spacing(0.75) },
  "& .MuiSvgIcon-root": { fontSize: "1.125rem" },
}));

const StyledDrawerHeader = styled("div")(({ theme }) => ({
  display: "flex",
  justifyContent: "space-between",
}));

const StyledDrawer = styled(Drawer)(({ theme }) => ({
  padding: theme.spacing(2),
  width: drawerWidth,
}));

const StyledDrawerTitle = styled("div")(({ theme }) => ({
  alignSelf: "center",
  fontSize: "1.5rem",
  fontWeight: 400,
  paddingLeft: theme.spacing(1),
  color: theme.palette.secondary.main,
  fontFamily: "Mansalva, cursive",
  marginInlineStart: theme.spacing(1.5),
}));

const StyledToolbar = styled(Toolbar)(({ theme }) => ({
  maxWidth: "90rem",
  width: "100%",
  marginInline: "auto",
  gap: theme.spacing(1),
  justifyContent: "space-between",
  paddingLeft: theme.spacing(1.5),
  paddingRight: theme.spacing(2),
  [theme.breakpoints.up("md")]: {
    paddingLeft: theme.spacing(2),
    paddingRight: theme.spacing(2),
  },
}));

const StyledNav = styled("div")(() => ({
  minWidth: 0,
  flexGrow: 1,
  justifyContent: "space-between",
  alignItems: "center",
  display: "flex",
}));

const StyledMenuContainer = styled("div")(() => ({
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
}));

export default function Navigation() {
  const router = useRouter();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const isLoginPage = router.pathname === loginRoute;

  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  const { data: pingData } = useNotifications();
  const { authState } = useAuthContext();
  const isAuthenticated = isMounted && authState.authenticated;
  const isNativeEmbed = useIsNativeEmbed();
  const showPublicTrips = useFeatureValue("public_trips_enabled", false);
  const showDonations = useShowDonations();
  const isYearRecapEnabled = useFeatureValue(YEAR_RECAP_FLAG, false);
  const hasYearRecap = useHasYearRecap();
  const showYearRecap = isYearRecapEnabled && hasYearRecap;

  const { t } = useTranslation(GLOBAL);

  const shouldShowLanguagePickerSelect = useMemo(() => {
    if (!isMobile) return true;

    if (isMobile && authState.authenticated) return true;

    return false;
  }, [authState.authenticated, isMobile]);

  useEffect(() => setIsMounted(true), []);

  const handleDrawerOpen = () => {
    setOpen(true);
  };

  const handleDrawerClose = () => {
    setOpen(false);
  };

  const drawerItems = (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        justifyContent: "space-between",
      }}
    >
      <List>
        {(isAuthenticated ? loggedInDrawerMenu : loggedOutDrawerMenu)(t, pingData).map(
          ({ name, route, notificationCount, externalLink }) => (
            <ListItem
              component="button"
              key={name}
              sx={{
                background: "transparent",
                border: "none",

                "&:hover": {
                  backgroundColor: (theme) => theme.palette.grey[200],
                },
              }}
            >
              {externalLink ? (
                <ExternalNavButton route={route} label={name} labelVariant="h2" />
              ) : (
                <NavButton route={route} label={name} labelVariant="h2" notificationCount={notificationCount} />
              )}
            </ListItem>
          ),
        )}
      </List>

      <Box sx={{ marginX: "auto", marginBottom: theme.spacing(2) }} onClick={(e) => e.stopPropagation()}>
        <LanguagePickerSelect />
      </Box>
    </Box>
  );

  const loggedInMenuItems = useMemo(
    () => loggedInMenuDropDown(t, showDonations, showYearRecap, showPublicTrips),
    [t, showDonations, showYearRecap, showPublicTrips],
  );

  return (
    <StyledAppBar position="sticky" color="inherit">
      <StyledToolbar>
        <StyledNav>
          {isMobile && !isAuthenticated && (
            <>
              <IconButton aria-label={t("nav.open_drawer_a11y")} onClick={handleDrawerOpen} edge="start">
                <MenuIcon
                  sx={{
                    color: "var(--mui-palette-text-primary)",
                    fontSize: 24,
                  }}
                />
              </IconButton>
              <StyledDrawer
                variant="temporary"
                anchor="right"
                open={open}
                onClick={handleDrawerClose}
                ModalProps={{
                  keepMounted: true, // better open performance on mobile
                  onClose: handleDrawerClose,
                }}
              >
                <StyledDrawerHeader>
                  <StyledDrawerTitle>{t("couchers")}</StyledDrawerTitle>
                  <IconButton
                    aria-label={t("nav.close_drawer_a11y")}
                    onClick={handleDrawerClose}
                    sx={{ marginLeft: theme.spacing(1) }}
                  >
                    <CloseIcon />
                  </IconButton>
                </StyledDrawerHeader>
                {drawerItems}
              </StyledDrawer>
            </>
          )}
          <Box sx={{ display: "inline-flex", alignItems: "center" }}>
            <CouchersLogo isLoggedIn={isAuthenticated} />
          </Box>

          {!isMobile && (
            <StyledFlexbox>
              {(isAuthenticated ? loggedInNavMenu : loggedOutNavMenu)(t, pingData).map(
                ({ name, route, notificationCount, externalLink }) =>
                  externalLink ? (
                    <ExternalNavButton route={route} label={name} labelVariant="h3" key={`${name}-nav-button`} />
                  ) : (
                    <NavButton
                      route={route}
                      label={name}
                      key={`${name}-nav-button`}
                      notificationCount={notificationCount}
                    />
                  ),
              )}
            </StyledFlexbox>
          )}
        </StyledNav>
        <StyledMenuContainer>
          <Box sx={{ display: "flex", gap: 0.5, marginRight: 0.5 }}>
            {isNativeEmbed && !process.env.NEXT_PUBLIC_STORE_SCREENSHOTS && <ReportButton />}
            {!isAuthenticated && <DarkModeToggle />}
          </Box>
          {isAuthenticated ? (
            <>
              <LoggedInMenu
                menuOpen={menuOpen}
                notificationCount={pingData?.unseenNotificationCount}
                setMenuOpen={setMenuOpen}
                items={loggedInMenuItems}
              />
            </>
          ) : (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                width: "100%",
                gap: 2,
              }}
            >
              {shouldShowLanguagePickerSelect && <LanguagePickerSelect displayMode="icon" />}
              {!isLoginPage && (
                <Button variant="outlined" size={isMobile ? "small" : "medium"} onClick={() => router.push(loginRoute)}>
                  {t("login")}
                </Button>
              )}
              {isLoginPage && (
                <Button
                  variant="contained"
                  size={isMobile ? "small" : "medium"}
                  onClick={() => router.push(signupRoute)}
                >
                  {t("join_us")}
                </Button>
              )}
            </Box>
          )}
        </StyledMenuContainer>
      </StyledToolbar>
      <GlobalMessage />
      {showDonations && isAuthenticated && <DonationBanner />}
      {/* Bottom navigation for mobile browsers only (not native app) when logged in */}
      {isMobile && !isNativeEmbed && isAuthenticated && <BottomNavigation />}
    </StyledAppBar>
  );
}
