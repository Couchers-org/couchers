import { useFeatureValue } from "@growthbook/growthbook-react";
import { Box, styled, Typography } from "@mui/material";
import HtmlMeta from "components/HtmlMeta";
import EditCommunityPage from "features/communities/EditCommunityInfoPage";
import OnboardingNoteSlot from "features/onboardingNotes/OnboardingNoteSlot";
import PublicTripsOverview from "features/publicTrips/PublicTripsOverview";
import PublicTripsSection from "features/publicTrips/PublicTripsSection";
import { useTranslation } from "i18n";
import { COMMUNITIES } from "i18n/namespaces";
import { CommunityTab, routeToCommunity } from "routes";
import { theme } from "theme";

import CommunityBase from "../CommunityBase";
import CommunityInfoPage from "../CommunityInfoPage";
import { DiscussionsListPage, DiscussionsSection } from "../discussions";
import CommunityEventsList from "../events/CommunityEventsList";
import EventsSection from "../events/EventsSection";
import CommunityMembersList from "../members/CommunityMembersList";
import PageHeader from "../PageHeader";
import CommunityPageSubHeader from "./CommunityPageSubHeader";
import InfoPageSection from "./InfoPageSection";

const StyledTitle = styled(Typography)(() => ({
  marginTop: theme.spacing(3),
}));

const StyledNoteContainer = styled("div")(() => ({
  marginBottom: theme.spacing(3),
  "&:empty": { display: "none" },
}));

export default function CommunityPage({
  communityId,
  tab = "overview",
  edit = false,
}: {
  communityId: number;
  tab: CommunityTab | undefined;
  edit: boolean | undefined;
}) {
  const { t } = useTranslation([COMMUNITIES]);
  const isPublicTripsEnabled = useFeatureValue("public_trips_enabled", false);

  return (
    <CommunityBase communityId={communityId}>
      {({ community }) => {
        return (
          <>
            <HtmlMeta title={community.name} />
            {community.mainPage && !community.mainPage.photoUrl && <PageHeader page={community.mainPage} />}
            <CommunityPageSubHeader community={community} tab={tab} />

            {tab === "overview" ? (
              <Box
                sx={{
                  display: "grid",
                  gap: 4,
                  gridTemplateColumns: {
                    xs: "minmax(0,1fr)",
                    md: community.smallCommunityFeaturesEnabled ? "minmax(0,1fr) 330px" : "minmax(0,1fr)",
                  },
                  alignItems: "start",
                }}
              >
                <div>
                  <StyledTitle variant={community.mainPage?.photoUrl ? "h2" : "h1"}>
                    {t("communities:community_header", { name: community.name })}
                  </StyledTitle>
                  <InfoPageSection community={community} />
                  {community.smallCommunityFeaturesEnabled && (
                    <>
                      {isPublicTripsEnabled && (
                        <>
                          <StyledNoteContainer>
                            <OnboardingNoteSlot
                              placement="community.overview"
                              href={routeToCommunity(community.communityId, community.slug, "public-trips")}
                            />
                          </StyledNoteContainer>
                          <PublicTripsOverview community={community} />
                        </>
                      )}
                      <DiscussionsSection community={community} />
                    </>
                  )}
                </div>
                {community.smallCommunityFeaturesEnabled && (
                  <Box
                    component="aside"
                    sx={{
                      mt: { md: 3 },
                      p: 2.5,
                      borderRadius: "20px",
                      border: "1px solid var(--mui-palette-divider)",
                      bgcolor: "background.paper",
                    }}
                  >
                    <EventsSection community={community} />
                  </Box>
                )}
              </Box>
            ) : tab === "public-trips" && isPublicTripsEnabled ? (
              <PublicTripsSection community={community} />
            ) : tab === "info" ? (
              edit ? (
                <EditCommunityPage communityId={community.communityId} />
              ) : (
                <CommunityInfoPage community={community} />
              )
            ) : tab === "discussions" ? (
              <DiscussionsListPage community={community} />
            ) : tab === "events" ? (
              <CommunityEventsList community={community} />
            ) : tab === "members" ? (
              <CommunityMembersList communityId={community.communityId} memberCount={community.memberCount} />
            ) : null}
          </>
        );
      }}
    </CommunityBase>
  );
}
