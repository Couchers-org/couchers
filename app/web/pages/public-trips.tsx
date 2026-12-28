import { useFeatureValue } from "@growthbook/growthbook-react";
import { appGetLayout } from "components/AppRoute";
import MyPublicTripsPage from "features/publicTrips/MyPublicTripsPage";
import { appServerSideTranslations } from "i18n/appServerSideTranslations";
import { DEFAULT_LOCALE } from "i18n/locales";
import { COMMUNITIES, DASHBOARD, GLOBAL, NOTIFICATIONS, PUBLIC_TRIPS } from "i18n/namespaces";
import { GetStaticProps } from "next";

export const getStaticProps: GetStaticProps = async ({ locale }) => {
  return {
    props: {
      ...(await appServerSideTranslations(locale ?? DEFAULT_LOCALE, [
        GLOBAL,
        COMMUNITIES,
        DASHBOARD,
        NOTIFICATIONS,
        PUBLIC_TRIPS,
      ])),
    },
  };
};

export default function MyPublicTrips() {
  const isPublicTripsEnabled = useFeatureValue("public_trips_enabled", false);

  if (!isPublicTripsEnabled) {
    return null;
  }

  return <MyPublicTripsPage />;
}

MyPublicTrips.getLayout = appGetLayout({ isPrivate: true });
