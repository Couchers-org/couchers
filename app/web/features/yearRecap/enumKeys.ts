import { YearRecapPersonality, YearRecapStamp } from "proto/year_recap_pb";

function keyFor<T extends Record<string, string | number>>(values: T, prefix: string, value: number): string {
  const name = Object.keys(values).find((key) => values[key] === value) ?? "";
  return name.replace(prefix, "").toLowerCase();
}

/** e.g. YEAR_RECAP_STAMP_NIGHT_OWL -> "night_owl", for its strings and icon */
export function stampKey(stamp: YearRecapStamp): string {
  return keyFor(YearRecapStamp, "YEAR_RECAP_STAMP_", stamp);
}

/** e.g. YEAR_RECAP_PERSONALITY_KARMA_FARMER -> "karma_farmer", for its strings */
export function personalityKey(personality: YearRecapPersonality): string {
  return keyFor(YearRecapPersonality, "YEAR_RECAP_PERSONALITY_", personality);
}
