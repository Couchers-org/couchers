import { EventOutlined, PlaceOutlined, VisibilityOutlined, WavingHandOutlined } from "@mui/icons-material";
import { alpha, Box, Skeleton, styled, Typography } from "@mui/material";
import Avatar from "components/Avatar";
import { clampedTypographyWith } from "components/ClampedTypography";
import { useCommunity } from "features/communities/hooks";
import { PublicTrip } from "features/publicTrips/useListPublicTrips";
import { useTranslation } from "i18n";
import { localizeDateRange, localizeRelativeTimeUnit } from "i18n/datetimes";
import { DASHBOARD, PUBLIC_TRIPS } from "i18n/namespaces";
import Link from "next/link";
import { routeToCommunityPublicTrip, routeToMyPublicTrip } from "routes";
import { Temporal } from "temporal-polyfill";
import dayjs from "utils/dayjs";

export const CARD_WIDTH = 300;

const StyledCard = styled(Box)(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  padding: theme.spacing(1.5),
  border: "1px solid var(--mui-palette-divider)",
  borderRadius: 18,
  background: "var(--mui-palette-background-paper)",
  cursor: "pointer",
  transition: "border-color 0.2s, box-shadow 0.2s",
  minWidth: 0,
  overflow: "hidden",
  boxSizing: "border-box",
  "&:hover": {
    borderColor: "var(--mui-palette-primary-main)",
    boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
  },
}));

const PinTile = styled("div")(({ theme }) => ({
  width: 40,
  height: 40,
  borderRadius: "18px",
  background: alpha(theme.palette.primary.main, 0.1),
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
}));

const IdentityRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1.25),
}));

const TextBlock = styled("div")({
  minWidth: 0,
  flex: 1,
});

const SubLine = styled(Typography)({
  fontSize: 12,
  color: "var(--mui-palette-text-secondary)",
  display: "flex",
  alignItems: "center",
  gap: "3px",
  marginTop: 2,
  overflow: "hidden",
  "& > span": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

const DescriptionText = styled(clampedTypographyWith({ WebkitLineClamp: 2, ellipsis: true }))(({ theme }) => ({
  // Keep the author's line breaks, same as the full card.
  whiteSpace: "pre-line",
  fontSize: 12,
  color: "var(--mui-palette-text-secondary)",
  lineHeight: 1.4,
  marginTop: theme.spacing(0.75),
}));

const WhenChipStyled = styled("span")(({ theme }) => ({
  fontSize: 12,
  fontWeight: 700,
  borderRadius: 999,
  padding: "2px 8px",
  whiteSpace: "nowrap",
  flexShrink: 0,
  marginLeft: "auto",
  background: "var(--mui-palette-action-selected)",
  color: "var(--mui-palette-primary-main)",
}));

const MetaRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  // in case a translation is too long to share the row
  flexWrap: "wrap",
  gap: theme.spacing(1),
  marginTop: theme.spacing(1.5),
  paddingTop: theme.spacing(1.25),
  borderTop: "1px solid var(--mui-palette-divider)",
}));

function WhenChip({ fromDate, toDate, locale }: { fromDate: string; toDate: string; locale: string }) {
  const { t } = useTranslation([DASHBOARD]);
  const todayStart = dayjs().startOf("day");
  const fromStart = dayjs(fromDate).startOf("day");
  const toStart = dayjs(toDate).startOf("day");

  // Trips are date-only, so there is no time to say "now" from: anything covering today reads "Today".
  const isToday = !fromStart.isAfter(todayStart) && !toStart.isBefore(todayStart);
  const daysUntil = fromStart.diff(todayStart, "day");

  let label: string | null = null;
  if (isToday) {
    label = t("dashboard:today_label");
  } else if (daysUntil === 1) {
    label = localizeRelativeTimeUnit(daysUntil, "days", locale, { capitalize: true });
  }

  if (!label) return null;
  return <WhenChipStyled>{label}</WhenChipStyled>;
}

function GenderChip() {
  const { t } = useTranslation([DASHBOARD]);
  return (
    <Box
      component="span"
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: "3px",
        fontSize: "11px",
        fontWeight: 600,
        lineHeight: 1,
        whiteSpace: "nowrap",
        color: "var(--mui-palette-text-secondary)",
        flexShrink: 0,
        marginLeft: "auto",
      }}
    >
      <VisibilityOutlined sx={{ fontSize: "13px", display: "block" }} />
      {t("dashboard:public_trips.same_gender_only_indicator")}
    </Box>
  );
}

function OffersChip({ count }: { count: number }) {
  const { t } = useTranslation([DASHBOARD]);
  const label = t("dashboard:public_trips.invitations_count", { count });
  return (
    <Box
      component="span"
      role="img"
      aria-label={label}
      title={label}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: "3px",
        fontSize: "12px",
        fontWeight: 700,
        whiteSpace: "nowrap",
        color: count > 0 ? "var(--mui-palette-primary-dark)" : "var(--mui-palette-text-secondary)",
        flexShrink: 0,
      }}
    >
      <WavingHandOutlined sx={{ fontSize: "15px" }} />
      {count}
    </Box>
  );
}

export function DashboardPublicTripCard({
  trip,
  locale,
  offersCount,
  isOwnTrip,
  showCommunityName,
}: {
  trip: PublicTrip;
  locale: string;
  offersCount?: number;
  isOwnTrip?: boolean;
  // for lists spanning several communities
  showCommunityName?: boolean;
}) {
  const { t } = useTranslation([DASHBOARD, PUBLIC_TRIPS]);
  // When isOwnTrip is provided (even false), render in community-overview mode:
  // avatar instead of pin tile, user name instead of community name, no MetaRow.
  const communityMode = isOwnTrip !== undefined;

  const { data: community, isLoading: communityLoading } = useCommunity(communityMode ? 0 : trip.communityId);

  const dateRange = localizeDateRange(
    Temporal.PlainDateTime.from(trip.fromDate),
    Temporal.PlainDateTime.from(trip.toDate),
    locale,
    { abbreviate: true },
  );

  const hasFooter = !communityMode && (offersCount !== undefined || trip.sameGenderOnly);

  const href = communityMode
    ? routeToCommunityPublicTrip(trip.communityId, trip.communitySlug, trip.tripId)
    : routeToMyPublicTrip(trip.tripId);

  const { user } = trip;
  if (communityMode && !user) return null;

  return (
    <Link
      href={href}
      style={{
        display: "flex",
        textDecoration: "none",
        color: "inherit",
        width: "100%",
      }}
    >
      <StyledCard sx={{ flex: 1 }}>
        {community?.mainPage?.photoUrl && (
          <Box
            component="img"
            alt=""
            loading="lazy"
            src={community.mainPage.photoUrl}
            sx={{ objectFit: "cover", height: 100, margin: "-12px -12px 12px" }}
          />
        )}
        <IdentityRow>
          {communityMode ? (
            <Box
              sx={{
                position: "relative",
                width: "3rem",
                height: "3rem",
                flexShrink: 0,
              }}
            >
              <Avatar user={user!} isProfileLink={false} />
              {isOwnTrip && (
                <Box
                  sx={{
                    position: "absolute",
                    inset: 0,
                    borderRadius: "50%",
                    bgcolor: "rgba(0,0,0,0.55)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    pointerEvents: "none",
                    zIndex: 1,
                  }}
                >
                  <Typography
                    sx={{
                      color: "white",
                      fontWeight: 700,
                      fontSize: "0.65rem",
                      letterSpacing: "0.08em",
                    }}
                  >
                    {t("publicTrips:trip_card.you_overlay")}
                  </Typography>
                </Box>
              )}
            </Box>
          ) : (
            <PinTile>
              <PlaceOutlined sx={{ fontSize: 22, color: "var(--mui-palette-primary-main)" }} />
            </PinTile>
          )}
          <TextBlock>
            <Typography variant="h3" noWrap sx={{ fontSize: 16, fontWeight: 700, lineHeight: 1.3 }}>
              {communityMode ? user!.name : communityLoading ? <Skeleton width={80} /> : (community?.name ?? "—")}
            </Typography>
            <SubLine variant="body2">
              <EventOutlined style={{ fontSize: 12, flexShrink: 0 }} />
              <span>{dateRange}</span>
            </SubLine>
            {showCommunityName && (
              <SubLine variant="body2">
                <PlaceOutlined style={{ fontSize: 12, flexShrink: 0 }} />
                <span>{trip.communityName}</span>
              </SubLine>
            )}
          </TextBlock>
          <WhenChip fromDate={trip.fromDate} toDate={trip.toDate} locale={locale} />
        </IdentityRow>
        <DescriptionText variant="body2">{trip.description}</DescriptionText>
        {hasFooter && (
          <MetaRow>
            {offersCount !== undefined && <OffersChip count={offersCount} />}
            {trip.sameGenderOnly && <GenderChip />}
          </MetaRow>
        )}
      </StyledCard>
    </Link>
  );
}

export function DashboardPublicTripCardSkeleton({ showCommunityName }: { showCommunityName?: boolean }) {
  return (
    <Box
      sx={{
        p: 1.5,
        border: "1px solid var(--mui-palette-divider)",
        borderRadius: "18px",
        background: "var(--mui-palette-background-paper)",
      }}
    >
      <Box sx={{ display: "flex", gap: 1.25, alignItems: "center" }}>
        <Skeleton variant="rectangular" width={40} height={40} sx={{ borderRadius: "18px", flexShrink: 0 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Skeleton height={16} sx={{ mb: 0.5 }} />
          <Skeleton height={12} width="70%" />
          {showCommunityName && <Skeleton height={12} width="60%" />}
        </Box>
      </Box>
      <Skeleton height={12} sx={{ mt: 1 }} />
      <Skeleton height={12} width="80%" />
    </Box>
  );
}
