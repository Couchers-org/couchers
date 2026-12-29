import {
  Accessible,
  Bed,
  BoltOutlined,
  Checklist,
  ChildCare,
  DirectionsCar,
  Festival,
  People,
  Pets,
  SmokingRooms,
  WineBar,
} from "@mui/icons-material";
import { styled } from "@mui/material";
import {
  parkingDetailsLabels,
  sleepingArrangementLabelsShort,
  smokingLocationLabels,
} from "features/profile/constants";
import { TFunction, useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { ParkingDetails, SleepingArrangement, SmokingLocation, User } from "proto/api_pb";
import { firstName } from "utils/names";

import HomeAnswerList, { HomeAnswer, HomeAnswerRow } from "./HomeAnswerList";
import {
  ProfileSectionTitle,
  ProfileSubheading,
  ProfileText,
  ProfileTextSection,
  ProfileTextSections,
} from "./ProfileSectionHeadings";

// plain text like the sections above, so it isn't a third grey box next to the lists
const StyledHouseRules = styled("section")(({ theme }) => ({
  "& h3": { display: "flex", alignItems: "center", gap: theme.spacing(1) },
  "& h3 svg": { fontSize: 18, color: "var(--mui-palette-primary-main)" },
}));

// the two lists side by side on desktop, stacked on smaller screens
const StyledLists = styled("div")(({ theme }) => ({
  marginTop: theme.spacing(3),
  display: "grid",
  gap: theme.spacing(2),
  alignItems: "start",
  [theme.breakpoints.up("md")]: { gridTemplateColumns: "1fr 1fr" },
}));

const yesNo = (t: TFunction, value: boolean | undefined, details?: string): HomeAnswer => {
  if (value === undefined) return { kind: "unanswered" };
  if (!value) return { kind: "no", text: t("global:no") };
  // "Yes, a cat called Miso" reads as an answer, so it's shown as text without the tick
  return details ? { kind: "text", text: `${t("global:yes")}, ${details}` } : { kind: "yes", text: t("global:yes") };
};

const fromLabels = (labels: Record<number, string>, value: number, unanswered: number[]): HomeAnswer =>
  unanswered.includes(value) ? { kind: "unanswered" } : { kind: "text", text: labels[value] };

interface HomeProps {
  user: User.AsObject;
}

export default function Home({ user }: HomeProps) {
  const { t } = useTranslation([GLOBAL, PROFILE]);

  const hostingPreferences: HomeAnswerRow[] = [
    {
      icon: <BoltOutlined />,
      label: t("profile:home_info_headings.last_minute"),
      answer: yesNo(t, user.lastMinute?.value),
    },
    {
      icon: <People />,
      label: t("profile:home_info_headings.max_guests"),
      answer: user.maxGuests?.value ? { kind: "text", text: `${user.maxGuests.value}` } : { kind: "unanswered" },
    },
    {
      icon: <ChildCare />,
      label: t("profile:edit_home_questions.accept_kids"),
      answer: yesNo(t, user.acceptsKids?.value),
    },
    { icon: <Pets />, label: t("profile:edit_home_questions.accept_pets"), answer: yesNo(t, user.acceptsPets?.value) },
    {
      icon: <Festival />,
      label: t("profile:edit_home_questions.accept_camping"),
      answer: yesNo(t, user.campingOk?.value),
    },
    {
      icon: <WineBar />,
      label: t("profile:edit_home_questions.accept_drinking"),
      answer: yesNo(t, user.drinkingAllowed?.value),
    },
    {
      icon: <SmokingRooms />,
      label: t("profile:edit_home_questions.accept_smoking"),
      answer: fromLabels(smokingLocationLabels(t), user.smokingAllowed, [
        SmokingLocation.SMOKING_LOCATION_UNKNOWN,
        SmokingLocation.SMOKING_LOCATION_UNSPECIFIED,
      ]),
    },
    {
      icon: <Accessible />,
      label: t("profile:home_info_headings.wheelchair"),
      answer: yesNo(t, user.wheelchairAccessible?.value),
    },
  ];

  const myHome: HomeAnswerRow[] = [
    {
      icon: <Bed />,
      label: t("profile:home_info_headings.space"),
      answer: fromLabels(sleepingArrangementLabelsShort(t), user.sleepingArrangement, [
        SleepingArrangement.SLEEPING_ARRANGEMENT_UNKNOWN,
      ]),
    },
    { icon: <DirectionsCar />, label: t("profile:home_info_headings.parking"), answer: yesNo(t, user.parking?.value) },
    {
      icon: <DirectionsCar />,
      label: t("profile:home_info_headings.parking_details"),
      answer: fromLabels(parkingDetailsLabels(t), user.parkingDetails, [
        ParkingDetails.PARKING_DETAILS_UNKNOWN,
        ParkingDetails.PARKING_DETAILS_UNSPECIFIED,
      ]),
    },
    {
      icon: <People />,
      label: t("profile:home_info_headings.has_housemates"),
      answer: yesNo(t, user.hasHousemates?.value, user.housemateDetails?.value),
    },
    {
      icon: <ChildCare />,
      label: t("profile:home_info_headings.has_kids"),
      answer: yesNo(t, user.hasKids?.value, user.kidDetails?.value),
    },
    {
      icon: <Pets />,
      label: t("profile:home_info_headings.has_pets"),
      answer: yesNo(t, user.hasPets?.value, user.petDetails?.value),
    },
    {
      icon: <WineBar />,
      label: t("profile:home_info_headings.host_drinking"),
      answer: yesNo(t, user.drinksAtHome?.value),
    },
    {
      icon: <SmokingRooms />,
      label: t("profile:home_info_headings.host_smoking"),
      answer: yesNo(t, user.smokesAtHome?.value),
    },
  ];

  const texts: ProfileTextSection[] = [
    { heading: t("profile:home_info_headings.about_home"), source: user.aboutPlace },
    { heading: t("profile:home_info_headings.sleeping_arrangement"), source: user.sleepingDetails?.value },
    { heading: t("profile:home_info_headings.local_area"), source: user.area?.value },
    // the home's own "Additional information", where the design has home photos for now
    { heading: t("profile:heading.additional_information_section"), source: user.otherHostInfo?.value },
  ];

  return (
    <>
      <ProfileSectionTitle>
        {t("profile:heading.home_section_title", { name: firstName(user.name) })}
      </ProfileSectionTitle>

      <ProfileTextSections sections={texts} />

      {user.houseRules?.value && (
        <StyledHouseRules>
          <ProfileSubheading>
            <Checklist aria-hidden />
            {t("profile:home_info_headings.house_rules")}
          </ProfileSubheading>
          <ProfileText source={user.houseRules.value} />
        </StyledHouseRules>
      )}

      <StyledLists>
        <HomeAnswerList title={t("profile:home_info_headings.hosting_preferences")} rows={hostingPreferences} />
        <HomeAnswerList title={t("profile:home_info_headings.my_home")} rows={myHome} />
      </StyledLists>
    </>
  );
}
