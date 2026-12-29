import { YearRecapCityCardKind } from "proto/account_pb";
import { emptyYearRecap, fellOffYearRecap, fullYearRecap } from "test/fixtures/yearRecap";

import { getSlides, isShareable, ownCityFirst } from "./slideList";

const LISBON = { communityId: 1, name: "Lisbon", slug: "lisbon" };
const PORTO = { communityId: 2, name: "Porto", slug: "porto" };
const FARO = { communityId: 3, name: "Faro", slug: "faro" };

describe("getSlides", () => {
  it("shows every postcard to a member with something on each", () => {
    expect(getSlides(fullYearRecap)).toEqual([
      "hello",
      "memberSince",
      "corner",
      "hosting",
      "route",
      "footsteps",
      "words",
      "people",
      "community",
      "cityCard",
      "stamps",
      "personality",
      "together",
      "thanks",
      "nextMove",
      "invite",
    ]);
  });

  it("still gives a member who did nothing something to share", () => {
    expect(getSlides(emptyYearRecap)).toEqual([
      "hello",
      "memberSince",
      "personality",
      "together",
      "thanks",
      "nextMove",
      "invite",
    ]);
  });

  it("shows a postcard as soon as one of its numbers isn't zero", () => {
    const recap = {
      ...emptyYearRecap,
      community: { ...emptyYearRecap.community!, discussions: 1 },
      footsteps: { ...emptyYearRecap.footsteps!, travellersYourHostsHosted: 2 },
    };
    expect(getSlides(recap)).toEqual([
      "hello",
      "memberSince",
      "footsteps",
      "community",
      "personality",
      "together",
      "thanks",
      "nextMove",
      "invite",
    ]);
  });

  it("gives members who fell off a look back instead of this year's postcards", () => {
    expect(getSlides(fellOffYearRecap)).toEqual([
      "hello",
      "story",
      "remember",
      "wordsAllTime",
      "missed",
      "personality",
      "together",
      "thanks",
      "roundTwo",
      "invite",
    ]);
  });

  it("gives members who fell off their city's card too", () => {
    const recap = { ...fellOffYearRecap, cityCard: fullYearRecap.cityCard };
    expect(getSlides(recap)).toContain("cityCard");
    expect(getSlides(recap).indexOf("cityCard")).toBe(getSlides(recap).indexOf("personality") - 1);
  });
});

describe("isShareable", () => {
  it("keeps action cards for the member", () => {
    expect(isShareable("nextMove", fullYearRecap)).toBe(false);
    expect(isShareable("roundTwo", fellOffYearRecap)).toBe(false);
  });

  it.each([
    [YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_CALLING, false],
    [YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_RALLY, false],
    [YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_WELCOMING, true],
    [YearRecapCityCardKind.YEAR_RECAP_CITY_CARD_KIND_COME_VISIT, true],
  ])("shares a city card of kind %i: %s", (kind, shareable) => {
    const recap = { ...fullYearRecap, cityCard: { ...fullYearRecap.cityCard!, kind } };
    expect(isShareable("cityCard", recap)).toBe(shareable);
  });
});

describe("ownCityFirst", () => {
  it("moves the member's own city to the top and keeps the others in order", () => {
    expect(ownCityFirst([LISBON, PORTO, FARO], (place) => place, FARO.communityId)).toEqual([FARO, LISBON, PORTO]);
  });

  it("leaves the order alone when their city isn't on it", () => {
    expect(ownCityFirst([LISBON, PORTO], (place) => place, 99)).toEqual([LISBON, PORTO]);
    expect(ownCityFirst([LISBON, PORTO], (place) => place, undefined)).toEqual([LISBON, PORTO]);
  });
});
