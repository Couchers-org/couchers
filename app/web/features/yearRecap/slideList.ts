import { YearRecap } from "proto/account_pb";

export type SlideId =
  | "hello"
  | "hosting"
  | "route"
  | "footsteps"
  | "words"
  | "people"
  | "community"
  | "stamps"
  | "personality"
  | "together"
  | "thanks"
  | "invite";

/**
 * The postcards a member sees, in order. Hello, personality, Together, Thanks and the invite are for everyone, the rest only when
 * there's something to show. See docs/year_recap.md.
 */
export function getSlides(recap: YearRecap.AsObject): SlideId[] {
  const { hosting, surfing, footsteps, people, community } = recap;
  const hasData: Record<SlideId, boolean> = {
    hello: true,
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
    stamps: recap.stampsList.length > 0,
    personality: true,
    together: true,
    thanks: true,
    // last, so the recap ends by asking friends to join
    invite: true,
  };
  return (Object.keys(hasData) as SlideId[]).filter((id) => hasData[id]);
}
