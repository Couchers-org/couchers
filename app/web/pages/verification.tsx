import { appGetLayout } from "components/AppRoute";
import SettingsLayout from "features/auth/SettingsLayout";
import Verification from "features/auth/verification/VerificationPage";
import { appServerSideTranslations } from "i18n/appServerSideTranslations";
import { DEFAULT_LOCALE } from "i18n/locales";
import { AUTH } from "i18n/namespaces";
import { GetStaticProps } from "next";

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await appServerSideTranslations(locale ?? DEFAULT_LOCALE, [AUTH])),
  },
});

export default function VerificationPage() {
  return (
    <SettingsLayout>
      <Verification />
    </SettingsLayout>
  );
}

VerificationPage.getLayout = appGetLayout();
