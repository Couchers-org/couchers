import { appGetLayout } from "components/AppRoute";
import LoginsPageComponent from "features/auth/logins/LoginsPage";
import SettingsLayout from "features/auth/SettingsLayout";
import { appServerSideTranslations } from "i18n/appServerSideTranslations";
import { DEFAULT_LOCALE } from "i18n/locales";
import { AUTH, GLOBAL, NOTIFICATIONS } from "i18n/namespaces";
import { GetStaticProps } from "next";

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await appServerSideTranslations(locale ?? DEFAULT_LOCALE, [GLOBAL, AUTH, NOTIFICATIONS])),
  },
});

export default function LoginsPage() {
  return (
    <SettingsLayout>
      <LoginsPageComponent />
    </SettingsLayout>
  );
}

LoginsPage.getLayout = appGetLayout();
