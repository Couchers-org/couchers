import { emptyYearRecap, fellOffYearRecap, fullYearRecap } from "test/fixtures/yearRecap";

import { pickInviteFact } from "./inviteFact";

describe("pickInviteFact", () => {
  it("leads with hosting", () => {
    expect(pickInviteFact(fullYearRecap)).toEqual({ key: "invite.fact_hosted", count: 23 });
  });

  it("uses the distance travelled for a member who only surfed", () => {
    const recap = { ...fullYearRecap, hosting: { guests: 0, nights: 0, guestCountryCodesList: [] } };
    expect(pickInviteFact(recap)).toEqual({ key: "invite.fact_distance", distanceKm: 8412 });
  });

  it("falls back to the community's size for a member who did nothing this year", () => {
    expect(pickInviteFact(emptyYearRecap)).toEqual({ key: "invite.fact_members", members: 100412 });
  });

  it("uses all-time numbers for members who fell off", () => {
    expect(pickInviteFact(fellOffYearRecap)).toEqual({ key: "invite.fact_hosted_all_time", count: 34 });
  });
});
