import { styled } from "@mui/material";
import Alert from "components/Alert";
import Button from "components/Button";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import { CalendarIcon } from "components/Icons";
import StyledLink from "components/StyledLink";
import TextBody from "components/TextBody";
import { Trans, useTranslation } from "i18n";
import { COMMUNITIES, GLOBAL } from "i18n/namespaces";
import { useRouter } from "next/router";
import { Community } from "proto/communities_pb";
import { routeToCommunity, routeToNewEvent } from "routes";
import { theme } from "theme";
import hasAtLeastOnePage from "utils/hasAtLeastOnePage";

import { SectionTitle } from "../CommunityPage";
import { useListCommunityEvents } from "../hooks";
import EventCard from "./EventCard";

const StyledLoadMoreButton = styled("div")(() => ({
  alignSelf: "center",
  display: "flex",
  justifyContent: "center",
  width: "100%",
}));

const StyledSection = styled("div")(() => ({
  display: "grid",
  rowGap: theme.spacing(2),
  gridTemplateColumns: "minmax(0,1fr)",
}));

const StyledCardContainer = styled("div")(({ theme }) => ({
  display: "grid",
  gap: theme.spacing(1.5),
  minWidth: 0,
}));
const StyledSelfCenteredButton = styled(Button)(() => ({
  justifySelf: "center",
}));

export default function EventsSection({ community }: { community: Community.AsObject }) {
  const { t } = useTranslation([GLOBAL, COMMUNITIES]);
  const router = useRouter();

  const { data, error, hasNextPage, isLoading } = useListCommunityEvents({
    communityId: community.communityId,
    pageSize: 3,
    type: "summary",
  });

  return (
    <StyledSection>
      <SectionTitle icon={<CalendarIcon />} variant="h2">
        {t("communities:events_title")}
      </SectionTitle>

      {error && <Alert severity="error">{error.message}</Alert>}
      {isLoading ? (
        <CenteredSpinner />
      ) : hasAtLeastOnePage(data, "eventsList") ? (
        <>
          <StyledCardContainer>
            {data.pages
              .flatMap((page) => page.eventsList)
              .filter((event) => !event.isCancelled)
              .map((event) => (
                <EventCard row key={event.eventId} event={event} />
              ))}
          </StyledCardContainer>
          {hasNextPage && (
            <StyledLoadMoreButton>
              <StyledLink href={routeToCommunity(community.communityId, community.slug, "events")}>
                {t("global:nav.show_all_events")}
              </StyledLink>
            </StyledLoadMoreButton>
          )}
        </>
      ) : (
        !error && (
          <TextBody>
            <Trans
              t={t}
              i18nKey="communities:events_empty_state"
              components={{ createEventLink: <StyledLink href={routeToNewEvent()} /> }}
            />
          </TextBody>
        )
      )}
      <StyledSelfCenteredButton onClick={() => router.push(routeToNewEvent(community.communityId))}>
        {t("communities:create_an_event")}
      </StyledSelfCenteredButton>
    </StyledSection>
  );
}
