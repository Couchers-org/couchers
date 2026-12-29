import { appGetLayout } from "components/AppRoute";
import Settings from "features/auth/Settings";
import SettingsLayout from "features/auth/SettingsLayout";
import { appServerSideTranslations } from "i18n/appServerSideTranslations";
import { DEFAULT_LOCALE } from "i18n/locales";
import { AUTH, DONATIONS, GLOBAL, NOTIFICATIONS } from "i18n/namespaces";
import { GetStaticProps } from "next";

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await appServerSideTranslations(locale ?? DEFAULT_LOCALE, [AUTH, GLOBAL, NOTIFICATIONS, DONATIONS])),
  },
});

export default function AccountSettingsPage() {
  return (
    <SettingsLayout>
      <Settings />
    </SettingsLayout>
  );
}

AccountSettingsPage.getLayout = appGetLayout();
