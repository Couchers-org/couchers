import { KeyRounded, PersonOutlineRounded, VerifiedOutlined } from "@mui/icons-material";
import { Typography } from "@mui/material";
import { BellIcon, FilterIcon } from "components/Icons";
import { useTranslation } from "i18n";
import { AUTH } from "i18n/namespaces";
import Link from "next/link";
import { useRouter } from "next/router";
import { ReactNode } from "react";
import {
  featurePreviewRoute,
  loginsSettingsRoute,
  notificationSettingsRoute,
  settingsRoute,
  verificationRoute,
} from "routes";

import styles from "./SettingsLayout.module.css";

export default function SettingsLayout({ children }: { children: ReactNode }) {
  const { pathname } = useRouter();
  const { t } = useTranslation(AUTH);
  const accountSections = [
    [t("account_settings_page.navigation.account"), settingsRoute, PersonOutlineRounded],
    [t("account_settings_page.navigation.notifications"), notificationSettingsRoute, BellIcon],
    [t("account_settings_page.navigation.logins"), loginsSettingsRoute, KeyRounded],
    [t("verification_page.settings_link.title"), verificationRoute, VerifiedOutlined],
    [t("feature_preview.title"), featurePreviewRoute, FilterIcon],
  ] as const;
  return (
    <div className={styles.settingsLayout}>
      <div>
        <Typography variant="h1">{t("account_settings_page.navigation.settings")}</Typography>
        <nav aria-label={t("account_settings_page.navigation.settings")} className={styles.settingsMenu}>
          {accountSections.map(([name, url, Icon]) => (
            <Link aria-current={pathname === url ? "page" : undefined} key={url} href={url}>
              <Icon />
              {name}
            </Link>
          ))}
        </nav>
      </div>
      <div>{children}</div>
    </div>
  );
}
