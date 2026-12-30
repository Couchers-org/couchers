import { useFeatureValue } from "@growthbook/growthbook-react";
import { TabContext } from "@mui/lab";
import { Box, Breadcrumbs, styled, Typography } from "@mui/material";
import FeatureBadge from "components/FeatureBadge";
import StyledLink from "components/StyledLink";
import TabBar from "components/TabBar";
import { useListSubCommunities } from "features/communities/hooks";
import { useTranslation } from "i18n";
import { COMMUNITIES, PUBLIC_TRIPS } from "i18n/namespaces";
import { useRouter } from "next/router";
import { Community } from "proto/communities_pb";
import { CommunityParent } from "proto/groups_pb";
import { ReactNode, useEffect } from "react";
import { CommunityTab, routeToCommunity } from "routes";

import JoinCommunityButton from "./JoinCommunityButton";
import SubCommunitiesDropdown from "./SubCommunitiesDropdown";

const StyledBreadcrumbsContainer = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: theme.spacing(1),
  [theme.breakpoints.down("sm")]: {
    flexDirection: "column",
    alignItems: "flex-start",
  },
}));

const StyledBreadcrumbs = styled(Breadcrumbs)(({ theme }) => ({
  minWidth: 0,
  "& ol": {
    justifyContent: "flex-start",
  },
  [theme.breakpoints.down("sm")]: {
    fontSize: theme.typography.body2.fontSize,
    "& .MuiTypography-root, & .MuiLink-root, & .MuiButton-root": {
      fontSize: "inherit",
    },
    "& li": {
      flexShrink: 0,
      whiteSpace: "nowrap",
    },
  },
}));

export default function CommunityPageSubHeader({
  community,
  tab,
}: {
  community: Community.AsObject;
  tab: CommunityTab;
}) {
  const { t } = useTranslation([COMMUNITIES, PUBLIC_TRIPS]);
  const isPublicTripsEnabled = useFeatureValue("public_trips_enabled", false);

  const router = useRouter();

  const {
    data: subCommunitiesData,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useListSubCommunities(community.communityId);
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const subCommunities = subCommunitiesData?.pages.flatMap((page) => page.communitiesList) ?? [];
  const communityTabBarLabels: Partial<Record<CommunityTab, string | ReactNode>> = {
    overview: t("communities:overview_label"),
    info: t("communities:local_info_label"),
    ...(community.smallCommunityFeaturesEnabled && {
      ...(isPublicTripsEnabled && {
        "public-trips": (
          <span style={{ display: "inline-flex", alignItems: "center" }}>
            {t("publicTrips:heading")}
            <FeatureBadge variant="new" />
          </span>
        ),
      }),
      discussions: t("communities:discussions_label"),
      events: t("communities:events_label"),
    }),
    members: t("communities:members_label"),
  };

  return (
    <>
      <StyledBreadcrumbsContainer
        sx={
          community.mainPage?.photoUrl
            ? {
                position: "relative",
                isolation: "isolate",
                backgroundImage: `linear-gradient(0deg, rgb(0 0 0 / 65%), transparent 85%),url("${community.mainPage.photoUrl}")`,
                backgroundSize: "cover",
                backgroundPosition: "center",
                minHeight: "clamp(12rem,24vw,18rem)",
                borderRadius: "26px",
                alignItems: "end",
                justifyContent: "space-between",
                color: "common.white",
                mt: 3,
                mb: 2,
                p: { xs: 2, md: 4 },
                "& .MuiBreadcrumbs-root, & .MuiBreadcrumbs-root a, & .MuiBreadcrumbs-root p": { color: "inherit" },
              }
            : undefined
        }
      >
        <Box sx={{ minWidth: 0 }}>
          <StyledBreadcrumbs aria-label={t("communities:community_breadcrumb_a11y")}>
            {community.parentsList
              .map((parent) => parent.community)
              .filter((communityParent): communityParent is CommunityParent.AsObject => !!communityParent)
              .map((communityParent, index, array) =>
                index === array.length - 1 ? (
                  <Typography
                    variant="body1"
                    key={`breadcrumb-${communityParent?.communityId}`}
                    sx={{
                      color: "var(--mui-palette-text-primary)",
                    }}
                  >
                    {communityParent.name}
                  </Typography>
                ) : (
                  <StyledLink
                    href={routeToCommunity(communityParent.communityId, communityParent.slug)}
                    key={`breadcrumb-${communityParent?.communityId}`}
                  >
                    {communityParent.name}
                  </StyledLink>
                ),
              )}
            {subCommunities.length > 0 && <SubCommunitiesDropdown subCommunities={subCommunities} />}
          </StyledBreadcrumbs>
          {community.mainPage?.photoUrl && (
            <Typography variant="h1" sx={{ fontSize: { xs: "2rem", md: "3rem" }, overflowWrap: "anywhere" }}>
              {community.name}
            </Typography>
          )}
        </Box>
        <JoinCommunityButton community={community} />
      </StyledBreadcrumbsContainer>
      <TabContext value={tab}>
        <TabBar
          ariaLabel={t("communities:community_tabs_a11y_label")}
          setValue={(newTab) =>
            router.push(
              `${routeToCommunity(community.communityId, community.slug, newTab === "overview" ? undefined : newTab)}`,
            )
          }
          labels={communityTabBarLabels}
        />
      </TabContext>
    </>
  );
}
