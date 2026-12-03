import { appGetLayout } from "components/AppRoute";
import YearRecapPage from "features/yearRecap/YearRecapPage";
import { appServerSideTranslations } from "i18n/appServerSideTranslations";
import { DEFAULT_LOCALE } from "i18n/locales";
import { GLOBAL, YEAR_RECAP } from "i18n/namespaces";
import { GetStaticProps } from "next";

export const getStaticProps: GetStaticProps = async ({ locale }) => ({
  props: {
    ...(await appServerSideTranslations(locale ?? DEFAULT_LOCALE, [GLOBAL, YEAR_RECAP])),
  },
});

export default function RecapPage() {
  return <YearRecapPage />;
}

RecapPage.getLayout = appGetLayout({
  isPrivate: true,
  variant: "full-width",
});
