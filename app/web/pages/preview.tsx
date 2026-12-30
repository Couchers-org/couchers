import { appGetLayout } from "components/AppRoute";
import FeaturePreview from "features/auth/FeaturePreview";
import SettingsLayout from "features/auth/SettingsLayout";
import { appServerSideTranslations } from "i18n/appServerSideTranslations";
import { DEFAULT_LOCALE } from "i18n/locales";
import { AUTH, GLOBAL, NOTIFICATIONS } from "i18n/namespaces";
import { GetStaticProps } from "next";

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await appServerSideTranslations(locale ?? DEFAULT_LOCALE, [AUTH, GLOBAL, NOTIFICATIONS])),
  },
});

export default function FeaturePreviewPage() {
  return (
    <SettingsLayout>
      <FeaturePreview />
    </SettingsLayout>
  );
}

FeaturePreviewPage.getLayout = appGetLayout();
