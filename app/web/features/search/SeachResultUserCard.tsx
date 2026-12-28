import { styled, Tooltip, Typography } from "@mui/material";
import { FlexboxProps } from "@mui/system";
import Avatar from "components/Avatar";
import { clampedTypographyWith } from "components/ClampedTypography";
import { ClockIcon } from "components/Icons";
import ProfileLink from "components/ProfileLink/ProfileLink";
import StrongVerificationBadge from "components/StrongVerificationBadge";
import { useImpressionRef, useLogEvent } from "features/analytics/hooks";
import { useSearchAnalytics } from "features/analytics/searchAnalyticsContext";
import { makeResultId, setSearchReferrer } from "features/analytics/searchAttribution";
import { useTranslation } from "i18n";
import { localizeRelativeTime } from "i18n/datetimes";
import { GLOBAL, PROFILE, SEARCH } from "i18n/namespaces";
import { TFunction } from "i18next";
import { SearchUser } from "proto/search_pb";
import { MouseEvent } from "react";
import { theme } from "theme";
import { timestampToInstant } from "utils/date";
import stripMarkdown from "utils/stripMarkdown";

import HostMeetupReferenceStatus from "./HostMeetupReferenceStatus";
import { aboutText, truncateWithEllipsis } from "./utils/constants";

interface SearchResultUserCardProps {
  isHighlighted?: boolean;
  onUserCardClick: (userId: number) => void;
  position: number;
  user: SearchUser.AsObject;
}

function responseRateBucket(user: SearchUser.AsObject): string | null {
  if (user.most) return "most";
  if (user.some) return "some";
  if (user.low) return "low";
  if (user.insufficientData) return "insufficient";
  return null;
}

function displayedAttributes(user: SearchUser.AsObject): Record<string, unknown> {
  const lastActive = user.lastActive ? timestampToInstant(user.lastActive).epochMilliseconds : null;
  return {
    has_avatar: user.avatarUrl.length > 0,
    has_about: user.profileSnippet.length > 0,
    profile_snippet_length: user.profileSnippet.length,
    age: user.age,
    gender: user.gender,
    hosting_status: user.hostingStatus,
    meetup_status: user.meetupStatus,
    num_references: user.numReferences,
    has_completed_profile: user.hasCompletedProfile,
    has_completed_my_home: user.hasCompletedMyHome,
    last_active_ms: lastActive,
    response_rate_bucket: responseRateBucket(user),
  };
}

const StyledCard = styled("div", {
  shouldForwardProp: (prop) => prop !== "isHighlighted",
})<{ isHighlighted: boolean }>(({ theme, isHighlighted }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(0.75),
  border: `1px solid var(--mui-palette-${isHighlighted ? "secondary-main" : "grey-200"})`,
  // a second pixel of outline without shifting the layout
  boxShadow: isHighlighted ? "0 0 0 1px var(--mui-palette-secondary-main)" : undefined,
  borderRadius: theme.spacing(2),
  padding: theme.spacing(1.5),
  height: "100%",
  width: "100%",
}));

const StyledAvatar = styled(Avatar)(() => ({
  width: "2.5rem",
  height: "2.5rem",
}));

const StyledTopContent = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1.5),
  flexShrink: 0,
}));

const StyledBottomContent = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(0.75),
  flexGrow: 1,
  width: "100%",
  wordBreak: "break-word",
}));

const FlexRow = styled("div")<{
  alignItems?: FlexboxProps["alignItems"];
  justifyContent?: FlexboxProps["justifyContent"];
}>(({ alignItems, justifyContent }) => ({
  display: "flex",
  alignItems: alignItems || "flex-start",
  flexGrow: 1,
  justifyContent: justifyContent || "flex-start",
  overflow: "hidden",
}));

const FlexColumn = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  width: "100%",
  overflow: "hidden",
}));

const ActivityLine = styled(Typography)(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(0.5),
  marginTop: "auto",
  fontSize: "0.75rem",
  color: "var(--mui-palette-grey-600)",

  "& svg": {
    fontSize: "0.875rem",
  },
}));

const HaikuContainer = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  justifyContent: "center", // vertical centering
  alignItems: "center",
  fontStyle: "italic",
  whiteSpace: "pre-line",
  lineHeight: 1.8,
  padding: theme.spacing(1),
  color: "var(--mui-palette-text-primary)",
  opacity: 0.2,
  textAlign: "center",
  flexGrow: 1,
}));

const ClampedAbout = styled(clampedTypographyWith({ WebkitLineClamp: 5 }))(({ theme }) => ({
  WebkitLineClamp: 5,
  fontSize: "0.875rem",
  lineHeight: 1.45,

  [theme.breakpoints.down("md")]: {
    WebkitLineClamp: 3,
  },
}));

const generateAboutText = (user: SearchUser.AsObject, t: TFunction) => {
  const missingAbout = user.profileSnippet.length === 0;
  const hasPhoto = user.avatarUrl.length > 0;

  if (missingAbout && !hasPhoto) {
    return (
      <HaikuContainer>
        <Typography
          variant="body1"
          sx={{
            [theme.breakpoints.down("md")]: {
              fontSize: ".9rem",
            },

            [theme.breakpoints.down("sm")]: {
              fontSize: ".82rem",
            },
          }}
        >
          {t("profile:incomplete_profile_haiku")}
        </Typography>
      </HaikuContainer>
    );
  } else {
    return <ClampedAbout component="div">{stripMarkdown(aboutText(user, t))}</ClampedAbout>;
  }
};

const replyRateKeys = {
  almostAll: "search:search_result.result_card.replies_almost_always_message",
  most: "search:search_result.result_card.replies_usually_message",
  some: "search:search_result.result_card.replies_sometimes_message",
  low: "search:search_result.result_card.replies_rarely_message",
} as const;

function replyRateKey(user: SearchUser.AsObject) {
  if (user.almostAll) return replyRateKeys.almostAll;
  if (user.most) return replyRateKeys.most;
  if (user.some) return replyRateKeys.some;
  if (user.low) return replyRateKeys.low;
  return null;
}

const SearchResultUserCard = ({
  isHighlighted = false,
  onUserCardClick,
  position,
  user,
}: SearchResultUserCardProps) => {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([GLOBAL, PROFILE, SEARCH]);

  const analytics = useSearchAnalytics();
  const logEvent = useLogEvent();
  const attrs = displayedAttributes(user);
  const resultId = analytics ? makeResultId(analytics.searchQueryId, user.userId, position) : null;

  const impressionProps = analytics
    ? {
        search_session_id: analytics.searchSessionId,
        search_query_id: analytics.searchQueryId,
        bfc_search_id: analytics.bfcSearchId,
        page_number: analytics.pageNumber,
        result_id: resultId,
        user_id: user.userId,
        position,
        surface: "list",
        ...attrs,
      }
    : {};
  const impressionRef = useImpressionRef("search.result_impressed", impressionProps, {
    threshold: 0.5,
    minDurationMs: 250,
  });

  const replyKey = replyRateKey(user);
  const activityParts = [
    user.lastActive &&
      t("search:search_result.result_card.active_message", {
        relative_time: localizeRelativeTime(user.lastActive, locale, { compact: true, smallestUnit: "hours", t }),
      }),
    replyKey && t(replyKey),
    // same wording as the profile page
    user.insufficientData && `${t("profile:response_rate_label")}: ${t("profile:response_rate_text_insufficient")}`,
  ].filter(Boolean);

  const handleUserCardClick = () => {
    onUserCardClick(user.userId);
  };

  const handleClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!analytics || !resultId) return;
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest("a");
    if (!anchor) return;
    setSearchReferrer({
      searchSessionId: analytics.searchSessionId,
      searchQueryId: analytics.searchQueryId,
      bfcSearchId: analytics.bfcSearchId,
      resultId,
      userId: user.userId,
    });
    logEvent("search.result_clicked", {
      search_session_id: analytics.searchSessionId,
      search_query_id: analytics.searchQueryId,
      bfc_search_id: analytics.bfcSearchId,
      page_number: analytics.pageNumber,
      result_id: resultId,
      user_id: user.userId,
      position,
      surface: "list",
      opened_in_new_tab: anchor.getAttribute("target") === "_blank" || e.metaKey || e.ctrlKey || e.button === 1,
      was_selected_on_map: isHighlighted,
      ...attrs,
    });
  };

  return (
    <StyledCard
      isHighlighted={isHighlighted}
      onClick={handleUserCardClick}
      onClickCapture={handleClickCapture}
      ref={analytics ? impressionRef : undefined}
    >
      <StyledTopContent>
        <StyledAvatar openInNewTab user={user} />
        <FlexColumn>
          <FlexRow justifyContent="space-between" alignItems="center">
            <FlexRow alignItems="center">
              <ProfileLink
                userId={user.userId}
                username={user.username}
                openInNewTab
                style={{ fontSize: "1.1rem", overflow: "hidden" }}
              >
                <Typography
                  variant="h2"
                  sx={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    marginRight: 1,
                  }}
                >
                  {user.name}
                </Typography>
              </ProfileLink>
              {user.hasStrongVerification && <StrongVerificationBadge />}
            </FlexRow>
            <ProfileLink userId={user.userId} username={user.username} openInNewTab showOpenIcon />
          </FlexRow>

          <FlexRow justifyContent="space-between">
            <Tooltip title={`${user.age} · ${user.gender} · ${user.city}`}>
              <Typography variant="body2" sx={{ color: "var(--mui-palette-grey-600)" }}>
                {`${user.age} · ${user.gender} · ${truncateWithEllipsis(user.city)}`}
              </Typography>
            </Tooltip>
          </FlexRow>
        </FlexColumn>
      </StyledTopContent>
      <StyledBottomContent>
        <HostMeetupReferenceStatus
          hostingStatus={user.hostingStatus}
          meetupStatus={user.meetupStatus}
          numberReferences={user.numReferences}
        />
        {generateAboutText(user, t)}
        {activityParts.length > 0 && (
          <ActivityLine>
            <ClockIcon aria-hidden />
            {activityParts.join(" · ")}
          </ActivityLine>
        )}
      </StyledBottomContent>
    </StyledCard>
  );
};

export default SearchResultUserCard;
