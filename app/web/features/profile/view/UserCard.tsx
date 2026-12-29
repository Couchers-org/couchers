import { TabPanel } from "@mui/lab";
import { Box, Card, styled } from "@mui/material";
import TabBar from "components/TabBar";
import useAccountInfo from "features/auth/useAccountInfo";
import { useProfileUser } from "features/profile/hooks/useProfileUser";
import About from "features/profile/view/About";
import Home from "features/profile/view/Home";
import References from "features/profile/view/References";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { TFunction } from "i18next";
import { GetAccountInfoRes } from "proto/account_pb";
import { User } from "proto/api_pb";
import { ReactNode } from "react";
import { UserTab } from "routes";

import ProfileSummary from "./ProfileSummary";
import UserTabContext from "./UserTabContext";

const REQUEST_ID = "request";

export const sectionLabels = (
  t: TFunction,
  user?: User.AsObject,
  isSuperuser?: GetAccountInfoRes.AsObject["isSuperuser"],
) => {
  return {
    about: t("profile:heading.about_me"),
    home: t("profile:heading.home"),
    references: (
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
        }}
      >
        {t("profile:heading.references")}
        {!!user?.numReferences && <StyledNumReferences>{user?.numReferences}</StyledNumReferences>}
      </Box>
    ),
    ...(isSuperuser ? { mod: t("global:mod") } : {}),
  };
};

const StyledDetailsCard = styled(Card)(({ theme }) => ({
  [theme.breakpoints.down("md")]: {
    margin: 0,
    width: "100%",
  },
  minWidth: 0,
  padding: theme.spacing(2, 3, 3),
  [theme.breakpoints.down("sm")]: { padding: theme.spacing(1.5, 2, 2) },
  "& .MuiTabPanel-root": { padding: theme.spacing(1, 0, 0) },
}));

const StyledNumReferences = styled("div")(({ theme }) => ({
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  backgroundColor: "var(--mui-palette-primary-main)",
  color: "var(--mui-palette-background-paper)",
  fontWeight: "bold",
  fontSize: "0.65rem",
  minWidth: "20px",
  height: "20px",
  borderRadius: 20,
  padding: theme.spacing(0, 0.5),
}));

export default function UserCard({
  top,
  onTabChange,
  tab,
  modPanel,
}: {
  top?: ReactNode;
  onTabChange: (tab: UserTab) => void;
  tab: UserTab;
  modPanel?: ReactNode;
}) {
  const { t } = useTranslation([PROFILE, GLOBAL]);
  const user = useProfileUser();
  const { data: accountInfo } = useAccountInfo();

  return (
    <Box id={REQUEST_ID} sx={{ minWidth: 0, scrollMarginTop: "calc(var(--nav-height, 4rem) + 16px)" }}>
      {top}
      {tab === "about" ? (
        <>
          <About key={user.userId} user={user} />
          <ProfileSummary onTabChange={onTabChange} showMod={!!accountInfo?.isSuperuser} />
        </>
      ) : (
        <StyledDetailsCard>
          <UserTabContext tab={tab}>
            <TabBar
              setValue={onTabChange}
              labels={sectionLabels(t, user, accountInfo?.isSuperuser)}
              ariaLabel={t("profile:section_tabs_a11y_label")}
              tabListSx={{
                mx: { xs: -2, md: 0 },
                mt: { xs: -1, md: 0 },
                "& .MuiTabs-scrollButtons": {
                  "&.Mui-disabled": { opacity: 0.3 },
                  width: { xs: 24, md: 40 },
                },
              }}
            />
            {modPanel}
            <TabPanel value="home">
              <Home user={user}></Home>
            </TabPanel>
            <TabPanel value="references">
              <References />
            </TabPanel>
          </UserTabContext>
        </StyledDetailsCard>
      )}
    </Box>
  );
}
