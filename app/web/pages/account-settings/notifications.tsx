import { appGetLayout } from "components/AppRoute";
import SettingsLayout from "features/auth/SettingsLayout";
import EditNotificationSettingsPageComponent from "features/notifications/EditNotificationSettingsPage";
import { appServerSideTranslations } from "i18n/appServerSideTranslations";
import { DEFAULT_LOCALE } from "i18n/locales";
import { AUTH, GLOBAL, NOTIFICATIONS } from "i18n/namespaces";
import { GetStaticProps } from "next";

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await appServerSideTranslations(locale ?? DEFAULT_LOCALE, [GLOBAL, AUTH, NOTIFICATIONS])),
  },
});

export default function EditNotificationSettingsPage() {
  return (
    <SettingsLayout>
      <EditNotificationSettingsPageComponent />
    </SettingsLayout>
  );
}

EditNotificationSettingsPage.getLayout = appGetLayout();
