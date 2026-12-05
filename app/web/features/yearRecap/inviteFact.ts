import { YearRecap } from "proto/year_recap_pb";

export type InviteFact =
  | { key: "invite.fact_hosted_all_time"; count: number }
  | { key: "invite.fact_stays_all_time"; count: number }
  | { key: "invite.fact_hosted"; count: number }
  | { key: "invite.fact_distance"; distanceKm: number }
  | { key: "invite.fact_stays"; count: number }
  | { key: "invite.fact_events"; count: number }
  | { key: "invite.fact_friends"; count: number }
  | { key: "invite.fact_members"; members: number };

// shorter trips don't make much of a headline
const MIN_DISTANCE_KM = 100;

/** The one thing about the member's year that best sells Couchers to a friend */
export function pickInviteFact(recap: YearRecap.AsObject): InviteFact {
  const guests = recap.hosting?.guests ?? 0;
  const distanceKm = recap.surfing?.distanceKm ?? 0;
  const stays = recap.surfing?.stays ?? 0;
  const events = recap.community?.eventsAttended ?? 0;
  const friends = recap.people?.newFriends ?? 0;
  // members who fell off have little this year, so their all-time numbers make the better pitch
  if (recap.lookback?.guestsHosted) return { key: "invite.fact_hosted_all_time", count: recap.lookback.guestsHosted };
  if (recap.lookback?.stays) return { key: "invite.fact_stays_all_time", count: recap.lookback.stays };
  if (guests > 0) return { key: "invite.fact_hosted", count: guests };
  if (distanceKm >= MIN_DISTANCE_KM) return { key: "invite.fact_distance", distanceKm };
  if (stays > 0) return { key: "invite.fact_stays", count: stays };
  if (events > 0) return { key: "invite.fact_events", count: events };
  if (friends > 0) return { key: "invite.fact_friends", count: friends };
  return { key: "invite.fact_members", members: recap.together?.members ?? 0 };
}
