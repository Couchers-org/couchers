import { styled } from "@mui/material";
import { useTranslation } from "i18n";
import { localizeYearMonth } from "i18n/datetimes";
import { YEAR_RECAP } from "i18n/namespaces";
import { localizeNumber } from "i18n/numbers";
import Link from "next/link";
import { YearRecap, YearRecapStop } from "proto/year_recap_pb";
import { ComponentType, forwardRef, useId, useMemo } from "react";
import { COUCHERS_LOGO_PATHS, COUCHERS_LOGO_VIEWBOX } from "resources/couchersLogoPaths";
import { eventsRoute, routeToEditProfile, searchRoute } from "routes";
import { Temporal } from "temporal-polyfill";

import { EARTH_CIRCUMFERENCE_KM, POSTCARD_COLORS } from "./constants";
import { personalityKey, stampKey } from "./enumKeys";
import { pickInviteFact } from "./inviteFact";
import Postcard, { BigNumber, Body, Chip, Chips, Heading, Kicker, PostcardColor, StatList, Tagline } from "./Postcard";
import { SlideId } from "./slideList";
import StampIcon from "./StampIcon";

interface SlideProps {
  recap: YearRecap.AsObject;
  name: string;
}

const MAX_CHIPS = 6;
const MAX_PASSPORT_STAMPS = 6;

function useDisplayNames(type: "region" | "language") {
  const { i18n } = useTranslation();
  return useMemo(() => new Intl.DisplayNames([i18n.language], { type, fallback: "code" }), [i18n.language, type]);
}

function NameChips({ codes, type }: { codes: string[]; type: "region" | "language" }) {
  const { t } = useTranslation(YEAR_RECAP);
  const names = useDisplayNames(type);
  return (
    <Chips>
      {codes.slice(0, MAX_CHIPS).map((code) => (
        <Chip key={code}>{names.of(code) ?? code}</Chip>
      ))}
      {codes.length > MAX_CHIPS && <Chip>{t("people.more_languages", { count: codes.length - MAX_CHIPS })}</Chip>}
    </Chips>
  );
}

const Stat = ({ value, label }: { value: number; label: string }) => {
  const { i18n } = useTranslation();
  return (
    <>
      <b>{localizeNumber(value, i18n.language)}</b>
      <span>{label}</span>
    </>
  );
};

const StyledMap = styled("svg")({ width: "100%", height: "auto", display: "block", overflow: "visible" });

const LABEL_FONT_SIZE = 4.2;
// rough width of a character at that size, to keep labels from overlapping
const LABEL_CHAR_WIDTH = LABEL_FONT_SIZE * 0.55;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

const VIEW_WIDTH = 100;
const VIEW_HEIGHT = 70;

/** Small boxes along the route line and around each dot, which labels must not cover */
function routeObstacles(points: { x: number; y: number }[]): Box[] {
  const around = (x: number, y: number, r: number) => ({ left: x - r, right: x + r, top: y - r, bottom: y + r });
  const obstacles = points.map(({ x, y }) => around(x, y, 3));
  points.slice(1).forEach((to, index) => {
    const from = points[index];
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 1.5);
    for (let step = 1; step < steps; step++) {
      obstacles.push(around(from.x + ((to.x - from.x) * step) / steps, from.y + ((to.y - from.y) * step) / steps, 1));
    }
  });
  return obstacles;
}

type Anchor = "start" | "end" | "middle";

/**
 * Places each city's label next to its dot (above, below, right or left) where it doesn't cover the route, a dot or
 * another label, and stays inside the map. A city with no free spot gets no label; its dot still shows.
 */
export function placeLabels(points: { city: string; x: number; y: number }[]) {
  const placed: Box[] = [];
  const obstacles = routeObstacles(points);
  const seen = new Set<string>();
  return points.map(({ city, x, y }) => {
    if (seen.has(city)) return undefined;
    seen.add(city);
    const width = city.length * LABEL_CHAR_WIDTH;
    const candidates: { x: number; y: number; anchor: Anchor }[] = [
      { x, y: y - 4.5, anchor: "middle" },
      { x, y: y + 8, anchor: "middle" },
      { x: x + 4, y: y + 1.5, anchor: "start" },
      { x: x - 4, y: y + 1.5, anchor: "end" },
    ];
    for (const candidate of candidates) {
      const left =
        candidate.anchor === "start"
          ? candidate.x
          : candidate.anchor === "end"
            ? candidate.x - width
            : candidate.x - width / 2;
      const box = { left, right: left + width, top: candidate.y - LABEL_FONT_SIZE, bottom: candidate.y + 1 };
      const isInside = box.left >= 0 && box.right <= VIEW_WIDTH && box.top >= 0 && box.bottom <= VIEW_HEIGHT;
      if (isInside && [...placed, ...obstacles].every((other) => !overlaps(box, other))) {
        placed.push(box);
        return candidate;
      }
    }
    return undefined;
  });
}

/** The member's stays as a dotted line, scaled to fill the box. Not a real map: just where the stops are relative to each other. */
function RouteMap({ stops }: { stops: YearRecapStop.AsObject[] }) {
  const points = useMemo(() => {
    const lats = stops.map((stop) => stop.lat);
    const lngs = stops.map((stop) => stop.lng);
    const [minLat, maxLat, minLng, maxLng] = [
      Math.min(...lats),
      Math.max(...lats),
      Math.min(...lngs),
      Math.max(...lngs),
    ];
    // each direction fills the box, so a mostly east-west trip isn't squashed into a line
    const scale = (value: number, min: number, max: number) => (max > min ? (value - min) / (max - min) : 0.5);
    return stops.map((stop) => ({
      city: stop.city,
      x: 12 + scale(stop.lng, minLng, maxLng) * 76,
      y: 58 - scale(stop.lat, minLat, maxLat) * 46,
    }));
  }, [stops]);
  const labels = useMemo(() => placeLabels(points), [points]);
  return (
    <StyledMap viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`} aria-hidden>
      <polyline
        points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
        fill="none"
        stroke={POSTCARD_COLORS.white}
        strokeWidth={1.2}
        strokeDasharray="2.5 2"
        strokeLinecap="round"
      />
      {points.map(({ city, x, y }, index) => {
        const label = labels[index];
        return (
          <g key={index}>
            <circle cx={x} cy={y} r={2.4} fill={POSTCARD_COLORS.ink} stroke={POSTCARD_COLORS.white} strokeWidth={1} />
            {label && (
              <text
                x={label.x}
                y={label.y}
                textAnchor={label.anchor}
                fontSize={LABEL_FONT_SIZE}
                fontWeight={500}
                fill={POSTCARD_COLORS.white}
              >
                {city}
              </text>
            )}
          </g>
        );
      })}
    </StyledMap>
  );
}

function Hello({ recap, name }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  return (
    <>
      <Kicker sx={{ marginTop: "8cqw" }}>{t("hello.kicker")}</Kicker>
      <BigNumber>{recap.year}</BigNumber>
      <Tagline>{t("hello.greeting", { name })}</Tagline>
      <Body>{t("hello.member_since", { year: recap.memberSinceYear, city: recap.city })}</Body>
    </>
  );
}

const MAX_MAP_COUNTRIES = 8;

/** Guests' countries around the edge, each with a dotted arrow to a house in the middle */
function HostingMap({ countryCodes }: { countryCodes: string[] }) {
  const markerId = useId();
  const shown = countryCodes.slice(0, MAX_MAP_COUNTRIES);
  const extra = countryCodes.length - shown.length;
  const labels = extra > 0 ? [...shown, `+${extra}`] : shown;
  const [centreX, centreY] = [50, 40];
  return (
    <StyledMap viewBox="0 0 100 80" aria-hidden>
      <defs>
        <marker id={markerId} viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M0 0 L6 3 L0 6z" fill={POSTCARD_COLORS.white} />
        </marker>
      </defs>
      {labels.map((label, index) => {
        // spread evenly around an oval, starting at the top
        const angle = -Math.PI / 2 + (index / labels.length) * Math.PI * 2;
        const x = centreX + Math.cos(angle) * 40;
        const y = centreY + Math.sin(angle) * 33;
        return (
          <g key={label}>
            <line
              x1={x}
              y1={y}
              x2={centreX + (x - centreX) * 0.3}
              y2={centreY + (y - centreY) * 0.3}
              stroke={POSTCARD_COLORS.white}
              strokeWidth={0.8}
              strokeDasharray="2 1.5"
              markerEnd={`url(#${markerId})`}
            />
            <circle cx={x} cy={y} r={5.4} fill={POSTCARD_COLORS.white} />
            <text x={x} y={y + 1.7} textAnchor="middle" fontSize={4.6} fontWeight={700} fill={POSTCARD_COLORS.deepTeal}>
              {label}
            </text>
          </g>
        );
      })}
      <circle cx={centreX} cy={centreY} r={9} fill={POSTCARD_COLORS.orange} />
      <path d="M45 42 L50 36.5 L55 42 L55 46 L45 46 Z" fill={POSTCARD_COLORS.white} />
    </StyledMap>
  );
}

function Hosting({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  const hosting = recap.hosting!;
  return (
    <>
      <Kicker>{t("hosting.kicker")}</Kicker>
      <Heading>{t("hosting.heading", { count: hosting.guests })}</Heading>
      {hosting.guestCountryCodesList.length > 0 && (
        <>
          <Body>{t("hosting.countries", { count: hosting.guestCountryCodesList.length })}</Body>
          <HostingMap countryCodes={hosting.guestCountryCodesList} />
          <Tagline>{t("hosting.without_leaving_home")}</Tagline>
        </>
      )}
      <Body>{t("hosting.nights", { count: hosting.nights })}</Body>
    </>
  );
}

function Route({ recap }: SlideProps) {
  const { t, i18n } = useTranslation(YEAR_RECAP);
  const surfing = recap.surfing!;
  const cityCount = new Set(surfing.routeList.map((stop) => stop.city.toLowerCase())).size;
  const percent = Math.round((surfing.distanceKm / EARTH_CIRCUMFERENCE_KM) * 100);
  return (
    <>
      <Kicker>{t("route.kicker", { year: recap.year })}</Kicker>
      {surfing.stays >= 2 && surfing.distanceKm > 0 ? (
        <>
          <BigNumber>{t("route.distance", { distance: localizeNumber(surfing.distanceKm, i18n.language) })}</BigNumber>
          <Body>{t("route.summary_cities", { count: cityCount })}</Body>
        </>
      ) : (
        <Heading>{t("route.stays", { count: surfing.stays })}</Heading>
      )}
      <RouteMap stops={surfing.routeList} />
      {percent >= 1 && <Tagline>{t("route.around_the_earth", { percent })}</Tagline>}
    </>
  );
}

function Footsteps({ recap }: SlideProps) {
  const { t, i18n } = useTranslation(YEAR_RECAP);
  const footsteps = recap.footsteps!;
  const cities = i18n.language
    ? new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(footsteps.trailblazerCitiesList)
    : footsteps.trailblazerCitiesList.join(", ");
  const followed = footsteps.membersInYourCities > 0 || footsteps.travellersYourHostsHosted > 0;
  return (
    <>
      <Kicker sx={{ color: POSTCARD_COLORS.orange, opacity: 1 }}>{t("footsteps.kicker")}</Kicker>
      {footsteps.trailblazerCitiesList.length > 0 && (
        <Heading sx={{ color: POSTCARD_COLORS.deepTeal }}>{t("footsteps.trailblazer_heading", { cities })}</Heading>
      )}
      {followed && (
        <>
          <Tagline sx={{ color: POSTCARD_COLORS.orange }}>{t("footsteps.followed_heading")}</Tagline>
          <StatList sx={{ "& b": { color: POSTCARD_COLORS.teal } }}>
            {footsteps.membersInYourCities > 0 && (
              <Stat
                value={footsteps.membersInYourCities}
                label={t("footsteps.members_in_your_cities", { count: footsteps.membersInYourCities })}
              />
            )}
            {footsteps.travellersYourHostsHosted > 0 && (
              <Stat
                value={footsteps.travellersYourHostsHosted}
                label={t("footsteps.travellers_your_hosts_hosted", { count: footsteps.travellersYourHostsHosted })}
              />
            )}
          </StatList>
        </>
      )}
    </>
  );
}

// the most used word is biggest
const WORD_SIZES = ["13cqw", "11cqw", "10cqw", "9cqw", "9cqw"];

const StyledWords = styled("div")({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "baseline",
  gap: "1cqw 4cqw",
  marginBlock: "2cqw",
  "& > span": { fontWeight: 700, lineHeight: 1.1, color: POSTCARD_COLORS.white },
});

function Words({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  return (
    <>
      <Kicker>{t("words.kicker")}</Kicker>
      {/* a lead-in, so it looks different from the words themselves */}
      <Body sx={{ opacity: 0.85 }}>{t("words.heading")}</Body>
      <WordList words={recap.referenceWordsList} />
      <Body>{t("words.references", { count: recap.community?.referencesReceived ?? 0 })}</Body>
    </>
  );
}

function WordList({ words }: { words: string[] }) {
  return (
    <StyledWords>
      {words.map((word, index) => (
        <span key={word} style={{ fontSize: WORD_SIZES[index] }}>
          {word}
        </span>
      ))}
    </StyledWords>
  );
}

// for members who fell off

function Story({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  const lookback = recap.lookback!;
  const stats = [
    { value: lookback.nightsHosted, label: t("story.nights_hosted", { count: lookback.nightsHosted }) },
    { value: lookback.stays, label: t("story.stays", { count: lookback.stays }) },
    {
      value: lookback.countriesVisitedList.length,
      label: t("story.countries_visited", { count: lookback.countriesVisitedList.length }),
    },
  ].filter(({ value }) => value > 0);
  return (
    <>
      <Kicker>{t("story.kicker", { year: lookback.sinceYear })}</Kicker>
      {lookback.guestsHosted > 0 ? (
        <>
          <Heading>{t("story.hosted_heading", { count: lookback.guestsHosted })}</Heading>
          {lookback.guestCountryCodesList.length > 0 && (
            <Body>{t("story.from_countries", { count: lookback.guestCountryCodesList.length })}</Body>
          )}
        </>
      ) : (
        <Heading>{t("story.surfed_heading", { count: lookback.stays })}</Heading>
      )}
      <StatList>
        {stats.map(({ value, label }) => (
          <Stat key={label} value={value} label={label} />
        ))}
      </StatList>
      <Tagline>{t("story.tagline")}</Tagline>
    </>
  );
}

function Remember({ recap }: SlideProps) {
  const { t, i18n } = useTranslation(YEAR_RECAP);
  const regions = useDisplayNames("region");
  const memory = recap.lookback!.memory!;
  const month = localizeYearMonth(Temporal.PlainYearMonth.from(memory.month), i18n.language);
  const city = memory.countryCode ? `${memory.city}, ${regions.of(memory.countryCode)}` : memory.city;
  const text = !memory.asHost
    ? t("remember.stayed", { month, city })
    : memory.guestCountryCode
      ? t("remember.hosted_from", { month, city, guest_country: regions.of(memory.guestCountryCode) })
      : t("remember.hosted", { month, city });
  return (
    <>
      <Kicker>{t("remember.kicker")}</Kicker>
      <Heading>{text}</Heading>
      <Tagline>{t("remember.tagline")}</Tagline>
    </>
  );
}

function WordsAllTime({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  const lookback = recap.lookback!;
  return (
    <>
      <Kicker>{t("words_all_time.kicker")}</Kicker>
      <Body sx={{ opacity: 0.85 }}>{t("words.heading")}</Body>
      <WordList words={lookback.referenceWordsList} />
      <Body>{t("words_all_time.references", { count: lookback.referencesReceived, year: lookback.sinceYear })}</Body>
    </>
  );
}

function Missed({ recap }: SlideProps) {
  const { t, i18n } = useTranslation(YEAR_RECAP);
  const lookback = recap.lookback!;
  return (
    <>
      <Kicker>{t("missed.kicker")}</Kicker>
      {lookback.membersJoinedNearYou > 0 && (
        <>
          <BigNumber>{localizeNumber(lookback.membersJoinedNearYou, i18n.language)}</BigNumber>
          <Heading>{t("missed.members_joined", { count: lookback.membersJoinedNearYou })}</Heading>
        </>
      )}
      {lookback.requestsNearYou > 0 && (
        <>
          <StatList>
            <Stat value={lookback.requestsNearYou} label={t("missed.requests", { count: lookback.requestsNearYou })} />
          </StatList>
          <Tagline>{t("missed.tagline")}</Tagline>
        </>
      )}
    </>
  );
}

// the buttons sit above the player's tap areas, so they can be pressed
const StyledActions = styled("div")({
  position: "relative",
  zIndex: 2,
  display: "flex",
  flexDirection: "column",
  gap: "3cqw",
  marginTop: "2cqw",
});

const StyledAction = styled(Link)({
  display: "block",
  padding: "3.5cqw 5cqw",
  borderRadius: 999,
  textAlign: "center",
  textDecoration: "none",
  fontSize: "4.6cqw",
  fontWeight: 700,
  backgroundColor: POSTCARD_COLORS.teal,
  color: POSTCARD_COLORS.white,
  "&:nth-of-type(n + 2)": {
    backgroundColor: "transparent",
    color: POSTCARD_COLORS.deepTeal,
    border: `0.5cqw solid ${POSTCARD_COLORS.teal}`,
  },
});

/** An action card, not for sharing: ways back into Couchers */
function RoundTwo() {
  const { t } = useTranslation(YEAR_RECAP);
  return (
    <>
      <Kicker sx={{ color: POSTCARD_COLORS.orange, opacity: 1 }}>{t("round_two.kicker")}</Kicker>
      <Heading sx={{ color: POSTCARD_COLORS.deepTeal }}>{t("round_two.heading")}</Heading>
      <StyledActions>
        <StyledAction href={routeToEditProfile()}>{t("round_two.hosting_button")}</StyledAction>
        <StyledAction href={searchRoute}>{t("round_two.search_button")}</StyledAction>
        <StyledAction href={eventsRoute}>{t("round_two.events_button")}</StyledAction>
      </StyledActions>
    </>
  );
}

function People({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  const people = recap.people!;
  return (
    <>
      <Kicker>{t("people.kicker")}</Kicker>
      <StatList sx={{ "& b": { color: POSTCARD_COLORS.lightTeal } }}>
        {people.newFriends > 0 && (
          <Stat value={people.newFriends} label={t("people.new_friends", { count: people.newFriends })} />
        )}
        {people.friendCountryCodesList.length > 0 && (
          <Stat
            value={people.friendCountryCodesList.length}
            label={t("people.friend_countries", { count: people.friendCountryCodesList.length })}
          />
        )}
        {people.languagesMetList.length > 0 && (
          <Stat
            value={people.languagesMetList.length}
            label={t("people.languages", { count: people.languagesMetList.length })}
          />
        )}
      </StatList>
      {people.languagesMetList.length > 0 && <NameChips codes={people.languagesMetList} type="language" />}
      <Tagline sx={{ color: POSTCARD_COLORS.lightOrange }}>{t("people.tagline")}</Tagline>
    </>
  );
}

function Community({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  const community = recap.community!;
  const stats = [
    { value: community.eventsAttended, label: t("community.events_attended", { count: community.eventsAttended }) },
    { value: community.eventsOrganized, label: t("community.events_organized", { count: community.eventsOrganized }) },
    {
      value: community.communitiesJoined,
      label: t("community.communities_joined", { count: community.communitiesJoined }),
    },
    { value: community.discussions, label: t("community.discussions", { count: community.discussions }) },
  ].filter(({ value }) => value > 0);
  return (
    <>
      <Kicker>{t("community.kicker")}</Kicker>
      {community.eventAttendees > 0 && (
        <Heading>{t("community.event_attendees_heading", { count: community.eventAttendees })}</Heading>
      )}
      <StatList>
        {stats.map(({ value, label }) => (
          <Stat key={label} value={value} label={label} />
        ))}
      </StatList>
      <Tagline>{t("community.tagline")}</Tagline>
    </>
  );
}

// three a row, so six stamps with their descriptions fit in two rows; a part-filled row is centred
const StyledPassport = styled("div")({
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: "5cqw 3cqw",
  marginTop: "2cqw",
  "& > *": { flex: "0 0 calc((100% - 6cqw) / 3)" },
});

const PASSPORT_COLORS = [POSTCARD_COLORS.teal, POSTCARD_COLORS.orange, POSTCARD_COLORS.deepTeal, "#c0392b"];
const PASSPORT_TILTS = [-4, 3, 2, -3, 4, -2];

const StyledPassportEntry = styled("div")({
  width: "100%",
  minWidth: 0,
  overflowWrap: "anywhere",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "1.5cqw",
  textAlign: "center",
});

// the shadow sits on a wrapper, so it follows the stamp's perforated edge
const StyledStampShadow = styled("div")({
  filter: "drop-shadow(0 0.6cqw 0.8cqw rgba(0, 0, 0, 0.2))",
});

// a postage stamp: white paper with perforated edges, a coloured frame and the stamp's icon
const StyledPerforatedStamp = styled("div")({
  "--hole": "0.9cqw",
  width: "16cqw",
  aspectRatio: "4 / 5",
  padding: "calc(2 * var(--hole))",
  backgroundColor: POSTCARD_COLORS.white,
  mask: `linear-gradient(#000 0 0) content-box, radial-gradient(var(--hole), #0000 98%, #000) calc(-1 * var(--hole)) calc(-1 * var(--hole)) / calc(2 * var(--hole)) calc(2 * var(--hole)) round`,
  WebkitMask: `linear-gradient(#000 0 0) content-box, radial-gradient(var(--hole), #0000 98%, #000) calc(-1 * var(--hole)) calc(-1 * var(--hole)) / calc(2 * var(--hole)) calc(2 * var(--hole)) round`,
});

const StyledStampFrame = styled("div")({
  width: "100%",
  height: "100%",
  display: "grid",
  placeItems: "center",
  border: "0.5cqw solid currentColor",
  "& svg": { fontSize: "10cqw" },
});

const StyledStampName = styled("div")({
  fontSize: "3.2cqw",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  lineHeight: 1.1,
});

const StyledStampDescription = styled("div")({
  fontSize: "2.9cqw",
  lineHeight: 1.2,
  color: POSTCARD_COLORS.ink,
  opacity: 0.8,
});

function Stamps({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  return (
    <>
      <Kicker sx={{ color: POSTCARD_COLORS.orange, opacity: 1 }}>{t("stamps.kicker")}</Kicker>
      <Heading sx={{ color: POSTCARD_COLORS.deepTeal }}>
        {t("stamps.heading", { count: recap.stampsList.length })}
      </Heading>
      <StyledPassport>
        {recap.stampsList.slice(0, MAX_PASSPORT_STAMPS).map((stamp, index) => {
          const key = stampKey(stamp) as "night_owl";
          const color = PASSPORT_COLORS[index % PASSPORT_COLORS.length];
          return (
            <StyledPassportEntry key={stamp}>
              <StyledStampShadow sx={{ transform: `rotate(${PASSPORT_TILTS[index]}deg)` }}>
                <StyledPerforatedStamp sx={{ color }}>
                  <StyledStampFrame>
                    <StampIcon stamp={stamp} />
                  </StyledStampFrame>
                </StyledPerforatedStamp>
              </StyledStampShadow>
              <StyledStampName sx={{ color }}>{t(`stamps.names.${key}`)}</StyledStampName>
              <StyledStampDescription>{t(`stamps.descriptions.${key}`)}</StyledStampDescription>
            </StyledPassportEntry>
          );
        })}
      </StyledPassport>
    </>
  );
}

// the personality sits in the middle of the postcard, not under the stamp
const StyledCentred = styled("div")({
  flex: 1,
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  gap: "4cqw",
  // cancels the space left for the corner stamp, so it's centred on the whole postcard
  marginTop: "-22cqw",
});

const StyledPersonalityCard = styled("div")({
  backgroundColor: POSTCARD_COLORS.paper,
  color: POSTCARD_COLORS.ink,
  borderRadius: "3cqw",
  padding: "6cqw",
  display: "grid",
  gap: "3cqw",
  transform: "rotate(-2deg)",
  boxShadow: "0 2cqw 6cqw rgba(0, 0, 0, 0.3)",
});

const StyledMiniStats = styled("div")({
  display: "grid",
  gridTemplateColumns: "repeat(3, 1fr)",
  gap: "2cqw",
  borderTop: "0.4cqw dashed #c9cfcd",
  paddingTop: "3cqw",
  textAlign: "center",
  "& b": { display: "block", fontSize: "7cqw", color: POSTCARD_COLORS.teal },
  "& span": { fontSize: "3.2cqw" },
});

function Personality({ recap, name }: SlideProps) {
  const { t, i18n } = useTranslation(YEAR_RECAP);
  const key = personalityKey(recap.personality) as "karma_farmer";
  // members who fell off show their all-time numbers, so it isn't all zeros
  const { lookback } = recap;
  const guests = lookback ? lookback.guestsHosted : (recap.hosting?.guests ?? 0);
  const stays = lookback ? lookback.stays : (recap.surfing?.stays ?? 0);
  const third = lookback
    ? {
        value: lookback.countriesVisitedList.length,
        label: t("personality.countries", { count: lookback.countriesVisitedList.length }),
      }
    : {
        value: recap.people?.newFriends ?? 0,
        label: t("personality.friends", { count: recap.people?.newFriends ?? 0 }),
      };
  return (
    <StyledCentred>
      <Kicker sx={{ textAlign: "center" }}>{t("personality.kicker", { year: recap.year })}</Kicker>
      <StyledPersonalityCard>
        <Kicker sx={{ color: POSTCARD_COLORS.orange, opacity: 1 }}>{t("personality.is_a", { name })}</Kicker>
        <BigNumber sx={{ fontSize: "10cqw", lineHeight: 1 }}>{t(`personality.names.${key}`)}</BigNumber>
        <Tagline sx={{ color: POSTCARD_COLORS.deepTeal }}>{t(`personality.lines.${key}`)}</Tagline>
        <StyledMiniStats>
          <div>
            <b>{localizeNumber(guests, i18n.language)}</b>
            <span>{t("personality.guests", { count: guests })}</span>
          </div>
          <div>
            <b>{localizeNumber(stays, i18n.language)}</b>
            <span>{t("personality.stays", { count: stays })}</span>
          </div>
          <div>
            <b>{localizeNumber(third.value, i18n.language)}</b>
            <span>{third.label}</span>
          </div>
        </StyledMiniStats>
      </StyledPersonalityCard>
    </StyledCentred>
  );
}

function Together({ recap }: SlideProps) {
  const { t, i18n } = useTranslation(YEAR_RECAP);
  const together = recap.together!;
  return (
    <>
      <Kicker>{t("together.kicker", { year: recap.year })}</Kicker>
      <BigNumber>{localizeNumber(together.members, i18n.language)}</BigNumber>
      <Heading>{t("together.heading")}</Heading>
      <StatList>
        <Stat value={together.newMembers} label={t("together.new_members", { count: together.newMembers })} />
        <Stat value={together.stays} label={t("together.stays", { count: together.stays })} />
      </StatList>
      <Tagline>{t("together.tagline")}</Tagline>
    </>
  );
}

function Invite({ recap, name }: SlideProps) {
  const { t, i18n } = useTranslation(YEAR_RECAP);
  const fact = pickInviteFact(recap);
  const factText =
    fact.key === "invite.fact_distance"
      ? t(fact.key, { distance: localizeNumber(fact.distanceKm, i18n.language) })
      : fact.key === "invite.fact_members"
        ? t(fact.key, { members: localizeNumber(fact.members, i18n.language) })
        : t(fact.key, { count: fact.count });
  return (
    <>
      <Kicker>{t("invite.kicker", { name })}</Kicker>
      <BigNumber sx={{ fontSize: "12cqw", textWrap: "balance" }}>{t("invite.heading")}</BigNumber>
      <Tagline sx={{ color: POSTCARD_COLORS.lightOrange }}>{factText}</Tagline>
      <Body>{t("invite.tagline")}</Body>
    </>
  );
}

const StyledThanksLogo = styled("svg")({
  width: "30cqw",
  height: "auto",
  fill: POSTCARD_COLORS.white,
  marginBottom: "2cqw",
});

function Thanks({ recap }: SlideProps) {
  const { t } = useTranslation(YEAR_RECAP);
  return (
    <StyledCentred sx={{ alignItems: "center", textAlign: "center" }}>
      <StyledThanksLogo viewBox={COUCHERS_LOGO_VIEWBOX} aria-hidden>
        {COUCHERS_LOGO_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </StyledThanksLogo>
      <BigNumber sx={{ fontSize: "12cqw", textWrap: "balance", maxWidth: "100%" }}>{t("thanks.heading")}</BigNumber>
      <Heading>{t("thanks.body", { year: recap.year })}</Heading>
      <Tagline>{t("thanks.tagline", { next_year: recap.year + 1 })}</Tagline>
    </StyledCentred>
  );
}

const SLIDES: Record<SlideId, { color: PostcardColor; Content: ComponentType<SlideProps> }> = {
  hello: { color: "teal", Content: Hello },
  hosting: { color: "deepTeal", Content: Hosting },
  route: { color: "orange", Content: Route },
  footsteps: { color: "paper", Content: Footsteps },
  words: { color: "teal", Content: Words },
  people: { color: "ink", Content: People },
  community: { color: "orange", Content: Community },
  stamps: { color: "paper", Content: Stamps },
  personality: { color: "ink", Content: Personality },
  together: { color: "teal", Content: Together },
  invite: { color: "deepTeal", Content: Invite },
  thanks: { color: "orange", Content: Thanks },
  story: { color: "deepTeal", Content: Story },
  remember: { color: "orange", Content: Remember },
  wordsAllTime: { color: "teal", Content: WordsAllTime },
  missed: { color: "ink", Content: Missed },
  roundTwo: { color: "paper", Content: RoundTwo },
};

// the Couchers logo, on every postcard's stamp
const CouchersLogoStamp = styled("svg")({ fill: POSTCARD_COLORS.orange });

interface SlideComponentProps extends SlideProps {
  id: SlideId;
}

/** One postcard. The ref is the element turned into the share image. */
const Slide = forwardRef<HTMLDivElement, SlideComponentProps>(function Slide({ id, recap, name }, ref) {
  const { color, Content } = SLIDES[id];
  return (
    <Postcard
      ref={ref}
      color={color}
      stamp={
        <CouchersLogoStamp viewBox={COUCHERS_LOGO_VIEWBOX}>
          {COUCHERS_LOGO_PATHS.map((d) => (
            <path key={d} d={d} />
          ))}
        </CouchersLogoStamp>
      }
    >
      <Content recap={recap} name={name} />
    </Postcard>
  );
});

export default Slide;
