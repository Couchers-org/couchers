import { YearRecap, YearRecapPersonality, YearRecapStamp } from "proto/year_recap_pb";

/** A member with something on every postcard */
export const fullYearRecap: YearRecap.AsObject = {
  year: 2026,
  memberSinceYear: 2023,
  city: "Berlin",
  hosting: { guests: 23, nights: 41, guestCountryCodesList: ["BR", "DE", "IT", "JP", "NL", "UA", "US"] },
  surfing: {
    stays: 6,
    nights: 15,
    distanceKm: 8412,
    routeList: [
      { city: "Lisbon", lat: 38.7, lng: -9.1, fromDate: "2026-03-02", countryCode: "PT" },
      { city: "Madrid", lat: 40.4, lng: -3.7, fromDate: "2026-03-09", countryCode: "ES" },
      { city: "Lyon", lat: 45.8, lng: 4.8, fromDate: "2026-05-14", countryCode: "FR" },
      { city: "Berlin", lat: 52.5, lng: 13.4, fromDate: "2026-07-01", countryCode: "DE" },
      { city: "Kraków", lat: 50.1, lng: 19.9, fromDate: "2026-09-20", countryCode: "PL" },
      { city: "Tbilisi", lat: 41.7, lng: 44.8, fromDate: "2026-10-05", countryCode: "GE" },
    ],
  },
  people: {
    newFriends: 12,
    friendCountryCodesList: ["BR", "DE", "ES", "FR", "GE", "IT", "JP", "NL", "PL", "PT", "UA", "US", "GB", "FI"],
    languagesMetList: ["deu", "spa", "por", "jpn", "ukr", "ita", "nld", "pol", "fra"],
  },
  community: {
    eventsAttended: 6,
    eventsOrganized: 2,
    eventAttendees: 86,
    referencesReceived: 9,
    communitiesJoined: 3,
    discussions: 7,
  },
  stampsList: [
    YearRecapStamp.YEAR_RECAP_STAMP_LIFESAVER,
    YearRecapStamp.YEAR_RECAP_STAMP_GIVE_AND_TAKE,
    YearRecapStamp.YEAR_RECAP_STAMP_COUCH_BOOMERANG,
    YearRecapStamp.YEAR_RECAP_STAMP_NIGHT_OWL,
    YearRecapStamp.YEAR_RECAP_STAMP_SUN_CHASER,
    YearRecapStamp.YEAR_RECAP_STAMP_PET_COMMITTEE,
  ],
  personality: YearRecapPersonality.YEAR_RECAP_PERSONALITY_KARMA_FARMER,
  together: { members: 100412, newMembers: 37218, stays: 18403, risingStarsList: [], mostActiveDiscussionsList: [] },
  footsteps: { trailblazerCitiesList: ["Tbilisi"], membersInYourCities: 34, travellersYourHostsHosted: 19 },
  referenceWordsList: ["kind", "hilarious", "amazing cook", "chill", "generous"],
  membersJoinedSameYear: 0,
  activeThisYear: true,
  referencesReceivedAllTime: 9,
  hostsSayYesList: [],
};

/** A member who didn't do anything this year */
export const emptyYearRecap: YearRecap.AsObject = {
  year: 2026,
  memberSinceYear: 2021,
  city: "Berlin",
  hosting: { guests: 0, nights: 0, guestCountryCodesList: [] },
  surfing: { stays: 0, nights: 0, distanceKm: 0, routeList: [] },
  people: { newFriends: 0, friendCountryCodesList: [], languagesMetList: [] },
  community: {
    eventsAttended: 0,
    eventsOrganized: 0,
    eventAttendees: 0,
    referencesReceived: 0,
    communitiesJoined: 0,
    discussions: 0,
  },
  stampsList: [],
  personality: YearRecapPersonality.YEAR_RECAP_PERSONALITY_PLANNING_ERA,
  together: { members: 100412, newMembers: 37218, stays: 18403, risingStarsList: [], mostActiveDiscussionsList: [] },
  footsteps: { trailblazerCitiesList: [], membersInYourCities: 0, travellersYourHostsHosted: 0 },
  referenceWordsList: [],
  membersJoinedSameYear: 0,
  activeThisYear: true,
  referencesReceivedAllTime: 0,
  hostsSayYesList: [],
};

/** A member who hosted a lot before this year, but had no stays this year */
export const fellOffYearRecap: YearRecap.AsObject = {
  ...emptyYearRecap,
  memberSinceYear: 2021,
  city: "Lisbon",
  personality: YearRecapPersonality.YEAR_RECAP_PERSONALITY_COUCH_LEGEND,
  lookback: {
    sinceYear: 2021,
    lastStayYear: 2023,
    guestsHosted: 34,
    nightsHosted: 96,
    guestCountryCodesList: ["BR", "DE", "FR", "IT", "JP", "NL", "PL", "US"],
    stays: 3,
    countriesVisitedList: ["ES", "FR", "PT"],
    memory: { month: "2023-03", city: "Lisbon", countryCode: "PT", asHost: true, guestCountryCode: "BR" },
    referenceWordsList: ["kind", "generous", "great cook"],
    referencesReceived: 28,
    membersJoinedNearYou: 1240,
    requestsNearYou: 214,
  },
};
