import { emptyYearRecap, fellOffYearRecap, fullYearRecap } from "test/fixtures/yearRecap";

import { getSlides } from "./slideList";

describe("getSlides", () => {
  it("shows every postcard to a member with something on each", () => {
    expect(getSlides(fullYearRecap)).toEqual([
      "hello",
      "hosting",
      "route",
      "footsteps",
      "words",
      "people",
      "community",
      "stamps",
      "personality",
      "together",
      "thanks",
      "invite",
    ]);
  });

  it("still gives a member who did nothing something to share", () => {
    expect(getSlides(emptyYearRecap)).toEqual(["hello", "personality", "together", "thanks", "invite"]);
  });

  it("shows a postcard as soon as one of its numbers isn't zero", () => {
    const recap = {
      ...emptyYearRecap,
      community: { ...emptyYearRecap.community!, discussions: 1 },
      footsteps: { ...emptyYearRecap.footsteps!, travellersYourHostsHosted: 2 },
    };
    expect(getSlides(recap)).toEqual([
      "hello",
      "footsteps",
      "community",
      "personality",
      "together",
      "thanks",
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
});
