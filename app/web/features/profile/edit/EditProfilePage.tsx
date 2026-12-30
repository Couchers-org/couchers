import { TabContext, TabPanel } from "@mui/lab";
import { Box, Button, Card, styled } from "@mui/material";
import HtmlMeta from "components/HtmlMeta";
import IconButton from "components/IconButton";
import { BackIcon, CouchIcon, PersonIcon } from "components/Icons";
import PageTitle from "components/PageTitle";
import TabBar from "components/TabBar";
import { useTranslation } from "i18n";
import Link from "next/link";
import { useRouter } from "next/router";
import React from "react";
import { EditUserTab, routeToEditProfile, routeToProfile, settingsRoute } from "routes";

import EditHostingPreference from "./EditHostingPreference";
import EditProfile from "./EditProfile";

const DetailsCard = styled(Card)(({ theme }) => ({
  [theme.breakpoints.down("md")]: {
    margin: 0,
    width: "100%",
  },
  minWidth: 0,
  flexGrow: 1,
  marginRight: 0,
  padding: 0,
  boxShadow: "none",
  border: "none",
  backgroundColor: "transparent",
  backgroundImage: "none",
}));

const Root = styled("div")(({ theme }) => ({
  paddingTop: theme.spacing(1),
  [theme.breakpoints.up("md")]: {
    paddingTop: 0,
    display: "flex",
  },
}));

const TabPanelStyled = styled(TabPanel)(({ theme }) => ({
  padding: theme.spacing(2, 0, 0),
}));

const HeaderContainer = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  marginBottom: theme.spacing(1),
}));

const LeftHeader = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
}));

const BackButton = styled(IconButton)(({ theme }) => ({
  minWidth: "auto",
  padding: theme.spacing(1),
  borderRadius: "50%",
  color: "var(--mui-palette-text-secondary)",
  "&:hover": {
    backgroundColor: "var(--mui-palette-action-hover)",
    color: "var(--mui-palette-text-primary)",
  },
}));

export default function EditProfilePage({ tab = "about" }: { tab?: EditUserTab }) {
  const { t } = useTranslation();
  const router = useRouter();

  return (
    <Box sx={{ width: "100%", maxWidth: 790, marginInline: "auto", py: 2 }}>
      <HtmlMeta title={t("profile:heading.edit_profile")} />
      <HeaderContainer>
        <LeftHeader>
          <BackButton onClick={() => router.push(routeToProfile())} aria-label={t("global:back")}>
            <BackIcon />
          </BackButton>
          <PageTitle>{t("profile:heading.edit_profile")}</PageTitle>
        </LeftHeader>
        <Button component={Link} variant="text" color="primary" href={settingsRoute}>
          {t("global:nav.account_settings")}
        </Button>
      </HeaderContainer>
      <Root>
        <DetailsCard>
          <TabContext value={tab}>
            <TabBar
              setValue={(newTab) => router.push(routeToEditProfile(newTab))}
              labels={{
                about: (
                  <Box sx={{ display: "flex", alignItems: "center" }}>
                    <PersonIcon sx={{ mr: 1, fontSize: 22 }} />
                    {t("profile:heading.about_me")}
                  </Box>
                ),
                home: (
                  <Box sx={{ display: "flex", alignItems: "center" }}>
                    <CouchIcon sx={{ mr: 1, fontSize: 22 }} />
                    {t("profile:heading.home")}
                  </Box>
                ),
              }}
              ariaLabel={t("profile:edit_profile_tab_bar_a11y_label")}
            />
            <TabPanelStyled value="about">
              <EditProfile />
            </TabPanelStyled>
            <TabPanelStyled value="home">
              <EditHostingPreference />
            </TabPanelStyled>
          </TabContext>
        </DetailsCard>
      </Root>
    </Box>
  );
}
