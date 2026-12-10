import {
  AutoAwesomeRounded,
  BackpackRounded,
  BedtimeRounded,
  BoltRounded,
  CakeRounded,
  CelebrationRounded,
  EmojiEventsRounded,
  EventNoteRounded,
  HandshakeRounded,
  HotelRounded,
  KeyRounded,
  LoopRounded,
  MarkChatReadRounded,
  MenuBookRounded,
  PetsRounded,
  PlaceRounded,
  PublicRounded,
  RedeemRounded,
  ScheduleRounded,
  SupportRounded,
  SwapHorizRounded,
  TimerRounded,
  TranslateRounded,
  WbSunnyRounded,
  WbTwilightRounded,
} from "@mui/icons-material";
import { SvgIconProps } from "@mui/material";
import { YearRecapStamp } from "proto/year_recap_pb";
import { ComponentType } from "react";

const STAMP_ICONS: Partial<Record<YearRecapStamp, ComponentType<SvgIconProps>>> = {
  [YearRecapStamp.YEAR_RECAP_STAMP_LIFESAVER]: SupportRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_WORLD_FROM_YOUR_COUCH]: PublicRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_GIVE_AND_TAKE]: SwapHorizRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_BRIDGE_BUILDER]: HandshakeRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_POLYGLOT_HOST]: TranslateRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_REFERENCE_ROYALTY]: EmojiEventsRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_NIGHT_OWL]: BedtimeRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_EARLY_BIRD]: WbTwilightRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_NOVELIST]: MenuBookRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_SPONTANEOUS]: BoltRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_PLANNER]: EventNoteRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_BASICALLY_A_ROOMMATE]: KeyRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_ONE_NIGHT_WONDER]: HotelRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_WEEKEND_WARRIOR]: BackpackRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_COUCH_BOOMERANG]: LoopRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_HOLIDAY_HERO]: RedeemRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_TIME_ZONE_HOPPER]: ScheduleRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_COUCH_DEBUT]: AutoAwesomeRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_PARTY_STARTER]: CelebrationRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_SPEEDY_REPLIER]: TimerRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_GHOST_BUSTER]: MarkChatReadRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_BIRTHDAY_ON_A_COUCH]: CakeRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_SUN_CHASER]: WbSunnyRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_PET_COMMITTEE]: PetsRounded,
  [YearRecapStamp.YEAR_RECAP_STAMP_EVENT_TOURIST]: PlaceRounded,
};

export default function StampIcon({ stamp, ...props }: { stamp: YearRecapStamp } & SvgIconProps) {
  const Icon = STAMP_ICONS[stamp] ?? AutoAwesomeRounded;
  return <Icon aria-hidden {...props} />;
}
