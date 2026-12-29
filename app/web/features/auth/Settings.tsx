import { Box, Button, Collapse, styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import HtmlMeta from "components/HtmlMeta";
import DarkModeSettings from "features/auth/DarkModeSettings";
import ChangeEmail from "features/auth/email/ChangeEmail";
import DoNotEmail from "features/auth/email/DoNotEmail";
import { ChangePassword } from "features/auth/password";
import Section from "features/auth/section/Section";
import Timezone from "features/auth/timezone/Timezone";
import Username from "features/auth/username/Username";
import NotificationSettings from "features/notifications/NotificationSettings";
import PushNotificationSettings from "features/notifications/PushNotificationSettings";
import LanguagePickerSettings from "features/translate/LanguagePickerSettings";
import { useTranslation } from "i18n";
import { AUTH, GLOBAL } from "i18n/namespaces";
import { ReactNode, useEffect, useState } from "react";
import { sendTestMobilePushNotification } from "service/notifications";
import { useIsNativeEmbed } from "utils/nativeLink";

import DeleteAccount from "./deletion/DeleteAccount";
import ManageDonations from "./donations/ManageDonations";
import FeaturePreviewLink from "./FeaturePreviewLink";
import LoginsLink from "./logins/LoginsLink";
import useAccountInfo from "./useAccountInfo";
import VerificationLink from "./verification/VerificationLink";
import VolunteerManagement from "./volunteer/VolunteerManagement";

const SectionGroup = styled("div")(({ theme }) => ({
  backgroundColor: "var(--mui-palette-background-paper)",
  border: "1px solid var(--mui-palette-divider)",
  borderRadius: 18,
  margin: theme.spacing(1.5, 0, 3.5),
  "&:first-of-type": { marginTop: 0 },
}));

const MarginWrapper = styled("div")(({ theme }) => ({
  padding: theme.spacing(2, 2.5),
  scrollMarginTop: theme.spacing(11),
  "&:empty": { display: "none" },
  "& + &:not(:empty)": { borderTop: "1px solid var(--mui-palette-divider)" },
  "& h2": { fontSize: "0.9375rem", fontWeight: 500, letterSpacing: 0 },
  "& p": { color: "var(--mui-palette-text-secondary)", fontSize: ".875rem", lineHeight: 1.4, marginTop: 4 },
  "& h2 + .MuiButton-root, & p + .MuiButton-root, & p + p:has(> .MuiButton-root)": { marginTop: theme.spacing(2) },
  "& form": { marginTop: theme.spacing(1) },
  [theme.breakpoints.down("sm")]: { padding: theme.spacing(2) },
}));

interface AccountRowProps {
  title: string;
  value: string;
  editable?: boolean;
  children: ReactNode;
}
function AccountRow({ title, value, editable, children }: AccountRowProps) {
  const { t } = useTranslation([AUTH, GLOBAL]);
  const [open, setOpen] = useState(false);
  return (
    <MarginWrapper>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.75 }}>
        <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
          <Typography variant="h2">{title}</Typography>
          <Typography>{value}</Typography>
        </Box>
        <Button aria-expanded={open} onClick={() => setOpen(!open)} sx={{ flexShrink: 0 }}>
          {open ? t("global:close") : editable ? t("global:edit") : t("account_settings_page.details")}
        </Button>
      </Box>
      <Collapse in={open} mountOnEnter>
        <Box sx={{ pt: 2 }}>{children}</Box>
      </Collapse>
    </MarginWrapper>
  );
}

export default function Settings() {
  const { t, i18n } = useTranslation([AUTH, GLOBAL]);
  const isNativeEmbed = useIsNativeEmbed();
  // Uncomment to enable test push notification button
  const [testPushLoading, setTestPushLoading] = useState(false);
  const [testPushMessage, setTestPushMessage] = useState<string | null>(null);

  const { data: accountInfo, error: accountInfoError, isLoading: isAccountInfoLoading } = useAccountInfo();

  // Uncomment to enable test push notification button
  const handleTestPush = async () => {
    setTestPushLoading(true);
    setTestPushMessage(null);
    try {
      await sendTestMobilePushNotification();
      setTestPushMessage("✅ Test notification sent! Check your phone.");
    } catch (error) {
      setTestPushMessage("❌ Failed to send test notification: " + (error as Error).message);
    } finally {
      setTestPushLoading(false);
    }
  };

  useEffect(() => {
    // Scroll to the element if there's a hash in the URL
    if (window.location.hash) {
      const id = window.location.hash.substring(1);
      const element = document.getElementById(id);
      if (element) {
        // Use a small timeout to ensure the page has fully rendered
        setTimeout(() => {
          element.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 100);
      }
    }
  }, [accountInfo]);

  return (
    <>
      <HtmlMeta title={t("account_settings_page.title")} />

      {isAccountInfoLoading ? (
        <CenteredSpinner />
      ) : accountInfoError ? (
        <Alert severity="error">{accountInfoError.message}</Alert>
      ) : accountInfo ? (
        <>
          <SectionGroup>
            <DarkModeSettings />
          </SectionGroup>
          <Typography variant="h2">{t("account_settings_page.navigation.account")}</Typography>
          <SectionGroup>
            <AccountRow title={t("account_settings_page.username_section.title")} value={accountInfo.username}>
              <Username username={accountInfo.username} />
            </AccountRow>
            <AccountRow title={t("account_settings_page.email")} value={accountInfo.email} editable>
              <ChangeEmail email={accountInfo.email} />
            </AccountRow>
            <AccountRow title={t("account_settings_page.timezone_section.title")} value={accountInfo.timezone}>
              <Timezone timezone={accountInfo.timezone} />
            </AccountRow>
            <AccountRow title={t("account_form.password.field_label")} value="••••••••" editable>
              <ChangePassword />
            </AccountRow>
            <AccountRow
              title={t("global:language_preference.form_title")}
              value={t(`global:language_names.${i18n.language}`)}
              editable
            >
              <LanguagePickerSettings />
            </AccountRow>
          </SectionGroup>
          <Typography variant="h2">{t("account_settings_page.navigation.membership")}</Typography>
          <SectionGroup>
            <MarginWrapper>
              <ManageDonations />
            </MarginWrapper>
            <MarginWrapper>
              <VolunteerManagement accountInfo={accountInfo} />
            </MarginWrapper>
            <MarginWrapper>
              <VerificationLink />
            </MarginWrapper>
            <MarginWrapper>
              <FeaturePreviewLink />
            </MarginWrapper>
          </SectionGroup>
          <Typography variant="h2">{t("account_settings_page.navigation.privacy")}</Typography>
          <SectionGroup>
            <MarginWrapper>{isNativeEmbed ? null : <PushNotificationSettings />}</MarginWrapper>
            <MarginWrapper style={process.env.NODE_ENV === "production" ? { display: "none" } : {}}>
              <Button variant="contained" onClick={handleTestPush} disabled={testPushLoading}>
                {testPushLoading ? "Sending..." : "🔔 Test Mobile Push Notification"}
              </Button>
              {testPushMessage && (
                <Alert severity={testPushMessage.startsWith("✅") ? "success" : "error"}>{testPushMessage}</Alert>
              )}
            </MarginWrapper>
            <MarginWrapper>
              <NotificationSettings />
            </MarginWrapper>
            <MarginWrapper>
              <LoginsLink />
            </MarginWrapper>
            <MarginWrapper id="do-not-email">
              <DoNotEmail />
            </MarginWrapper>
            <MarginWrapper>
              <Section
                title={t("account_settings_page.gender_section.title")}
                content={t("account_settings_page.gender_section.explanation")}
              />
            </MarginWrapper>
            <MarginWrapper>
              <Section
                title={t("account_settings_page.birth_date_section.title")}
                content={t("account_settings_page.birth_date_section.explanation")}
              />
            </MarginWrapper>
            <MarginWrapper>
              <DeleteAccount username={accountInfo.username} />
            </MarginWrapper>
          </SectionGroup>
        </>
      ) : null}
    </>
  );
}
