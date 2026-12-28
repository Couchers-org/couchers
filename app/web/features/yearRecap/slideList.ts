import { YearRecap, YearRecapCityCardKind, YearRecapLookback, YearRecapPlace } from "proto/account_pb";

export type SlideId =
  | "hello"
  | "memberSince"
  | "corner"
  | "hosting"
  | "route"
  | "footsteps"
  | "words"
  | "people"
  | "community"
  | "cityCard"
  | "stamps"
  | "personality"
  | "together"
  | "thanks"
  | "nextMove"
  | "invite"
  // for members who fell off
  | "story"
  | "remember"
  | "wordsAllTime"
  | "missed"
  | "roundTwo";

const hasCityCard = (recap: YearRecap.AsObject) =>
  !!recap.cityCard && recap.cityCard.kind !== YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_UNSPECIFIED;

/**
 * The postcards a member sees, in order. Hello, Member since, personality, Together, Thanks, Your 2027 move and the
 * invite are for everyone, the rest only when there's something to show.
 */
export function getSlides(recap: YearRecap.AsObject): SlideId[] {
  if (recap.lookback) return getFellOffSlides(recap, recap.lookback);
  const { hosting, surfing, footsteps, people, community } = recap;
  const hasData: Partial<Record<SlideId, boolean>> = {
    hello: true,
    memberSince: true,
    // Phylax leaves it out when every line is below its minimum
    corner: !!recap.corner,
    hosting: (hosting?.guests ?? 0) > 0,
    route: (surfing?.stays ?? 0) > 0,
    footsteps:
      (footsteps?.trailblazerCitiesList.length ?? 0) > 0 ||
      (footsteps?.membersInYourCities ?? 0) > 0 ||
      (footsteps?.travellersYourHostsHosted ?? 0) > 0,
    words: recap.referenceWordsList.length > 0,
    people:
      (people?.newFriends ?? 0) > 0 ||
      (people?.friendCountryCodesList.length ?? 0) > 0 ||
      (people?.languagesMetList.length ?? 0) > 0,
    community:
      (community?.eventsAttended ?? 0) > 0 ||
      (community?.eventsOrganized ?? 0) > 0 ||
      (community?.communitiesJoined ?? 0) > 0 ||
      (community?.discussions ?? 0) > 0,
    cityCard: hasCityCard(recap),
    stamps: recap.stampsList.length > 0,
    personality: true,
    together: true,
    thanks: true,
    // not shared, so it comes before the invite
    nextMove: true,
    // last, so the recap ends by asking friends to join
    invite: true,
  };
  return (Object.keys(hasData) as SlideId[]).filter((id) => hasData[id]);
}

/** Members who fell off (stays before this year, none this year) get a look back instead of this year's postcards */
function getFellOffSlides(recap: YearRecap.AsObject, lookback: YearRecapLookback.AsObject): SlideId[] {
  const hasData: Partial<Record<SlideId, boolean>> = {
    hello: true,
    story: true,
    remember: !!lookback.memory,
    wordsAllTime: lookback.referenceWordsList.length > 0,
    missed: lookback.membersJoinedNearYou > 0 || lookback.requestsNearYou > 0,
    cityCard: hasCityCard(recap),
    personality: true,
    together: true,
    thanks: true,
    // not shared, so it comes before the invite
    roundTwo: true,
    invite: true,
  };
  return (Object.keys(hasData) as SlideId[]).filter((id) => hasData[id]);
}

const ACTION_CITY_CARDS = [
  YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_CALLING,
  YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_RALLY,
];

/** Action cards are for the member, not for sharing */
export function isShareable(id: SlideId, recap: YearRecap.AsObject): boolean {
  if (id === "roundTwo" || id === "nextMove") return false;
  if (id === "cityCard") return !ACTION_CITY_CARDS.includes(recap.cityCard!.kind);
  return true;
}

/** The member's own city leads a leaderboard when it's on it; the rest keep their order */
export function ownCityFirst<T>(items: T[], placeOf: (item: T) => YearRecapPlace.AsObject | undefined, ownId?: number) {
  const ownIndex = ownId ? items.findIndex((item) => placeOf(item)?.communityId === ownId) : -1;
  if (ownIndex <= 0) return items;
  return [items[ownIndex], ...items.slice(0, ownIndex), ...items.slice(ownIndex + 1)];
}

/** The member's home community, from whichever card knows it */
export const ownCommunityId = (recap: YearRecap.AsObject) =>
  recap.corner?.place?.communityId || recap.cityCard?.place?.communityId || undefined;
