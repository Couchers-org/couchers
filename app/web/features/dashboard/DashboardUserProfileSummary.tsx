import { ChevronRightRounded } from "@mui/icons-material";
import { Alert, Box, Typography } from "@mui/material";
import Avatar from "components/Avatar";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { DASHBOARD } from "i18n/namespaces";
import Link from "next/link";
import { useTranslation } from "next-i18next";
import { connectionsRoute, routeToEditProfile, routeToProfile } from "routes";

export default function DashboardUserProfileSummary() {
  const { data: user, error, isLoading } = useCurrentUser();
  const { t } = useTranslation(DASHBOARD);
  if (error) return <Alert severity="error">{error}</Alert>;
  if (isLoading) return <CenteredSpinner />;
  if (!user) return null;
  return (
    <Box sx={{ pt: { md: 1.75 }, "& a:hover": { textDecoration: "underline" } }}>
      <Box
        component={Link}
        href={routeToProfile()}
        aria-label={t("profile_summary_view")}
        sx={{ display: "flex", gap: 1.5, alignItems: "center" }}
      >
        <Avatar user={user} isProfileLink={false} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography noWrap sx={{ fontWeight: 700 }}>
            {user.name}
          </Typography>
          <Typography noWrap variant="body2" color="text.secondary">
            {user.city}
          </Typography>
        </Box>
        <ChevronRightRounded fontSize="small" />
      </Box>
      <Box
        sx={{
          mt: 2,
          display: "flex",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 1,
          color: "primary.main",
          fontSize: ".875rem",
          fontWeight: 500,
        }}
      >
        <Link href={routeToEditProfile()}>{t("profile_summary_edit")}</Link>
        <Link href={connectionsRoute}>{t("connections")}</Link>
      </Box>
    </Box>
  );
}
