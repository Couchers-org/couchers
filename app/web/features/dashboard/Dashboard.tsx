import { useFeatureValue } from "@growthbook/growthbook-react";
import { useMediaQuery } from "@mui/material";
import HtmlMeta from "components/HtmlMeta";
import PageContainer from "components/PageContainer";
import PullToRefresh from "components/PullToRefresh";
import Celebration100k from "features/celebration100k/Celebration100k";
import OnboardingNoteSlot from "features/onboardingNotes/OnboardingNoteSlot";
import { dashboardKey } from "features/queryKeys";
import { YEAR_RECAP_FLAG } from "features/yearRecap/constants";
import YearRecapDashboardCard from "features/yearRecap/YearRecapDashboardCard";
import { useTranslation } from "i18n";
import { DASHBOARD, GLOBAL } from "i18n/namespaces";
import { theme } from "theme";

import CommunityEvents from "./CommunityEvents";
import styles from "./Dashboard.module.css";
import DashboardCommunityPublicTrips from "./DashboardCommunityPublicTrips";
import DashboardMyPublicTrips from "./DashboardMyPublicTrips";
import DashboardUserProfileSummary from "./DashboardUserProfileSummary";
import Hero from "./Hero";
import MyCommunities from "./MyCommunities";
import MyCommunitiesDiscussions from "./MyCommunitiesDiscussions";
import MyEvents from "./MyEvents";
import ReminderCarousel from "./ReminderCarousel";
import UpcomingStays from "./UpcomingStays";

export default function Dashboard() {
  const { t } = useTranslation([GLOBAL, DASHBOARD]);
  const showSidebar = useMediaQuery(theme.breakpoints.up("md"));
  const isPublicTripsEnabled = useFeatureValue("public_trips_enabled", false);
  const isYearRecapEnabled = useFeatureValue(YEAR_RECAP_FLAG, false);

  return (
    <>
      <PullToRefresh queryKeys={[[dashboardKey]]} />
      <Celebration100k autoPlay />
      <PageContainer>
        <Hero />
        <div className={styles.dashBody}>
          <aside className={styles.dashSide}>
            <DashboardUserProfileSummary />
            {showSidebar && (
              <>
                <MyEvents />
                <MyCommunities />
              </>
            )}
          </aside>
          <div className={styles.flow}>
            <HtmlMeta title={t("global:nav.dashboard")} />

            {isYearRecapEnabled && <YearRecapDashboardCard />}

            <ReminderCarousel />

            <UpcomingStays />

            {!showSidebar && <MyEvents />}

            <CommunityEvents />

            {isPublicTripsEnabled && (
              <>
                <OnboardingNoteSlot placement="dashboard.publicTrips" />
                <DashboardMyPublicTrips />
                <DashboardCommunityPublicTrips />
              </>
            )}

            <MyCommunitiesDiscussions />
            {!showSidebar && <MyCommunities />}
          </div>
        </div>
      </PageContainer>
    </>
  );
}
