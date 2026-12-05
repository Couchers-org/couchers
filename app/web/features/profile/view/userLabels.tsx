import { ChatBubbleOutlined } from "@mui/icons-material";
import { styled, Tooltip } from "@mui/material";
import { CheckCircleIcon, ErrorIcon } from "components/Icons";
import LabelAndText from "components/LabelAndText";
import { sleepingArrangementLabelsShort } from "features/profile/constants";
import { useLanguages } from "features/profile/hooks/useLanguages";
import { useTranslation } from "i18n";
import { localizeDuration, localizeYearMonth } from "i18n/datetimes";
import { COMMUNITIES, GLOBAL, PROFILE } from "i18n/namespaces";
import {
  BirthdateVerificationStatus,
  GenderVerificationStatus,
  HostingStatus,
  SleepingArrangement,
  User,
} from "proto/api_pb";
import { Temporal } from "temporal-polyfill";
import { theme } from "theme";
import { timestampToPlainDateTime } from "utils/date";

interface Props {
  user: User.AsObject;
}

export const ResponseRateText = ({
  user,
}: {
  user: Pick<User.AsObject, "insufficientData" | "low" | "some" | "most" | "almostAll">;
}) => {
  const { t } = useTranslation([PROFILE]);

  let rateText = undefined;

  if (user.insufficientData) {
    rateText = t("response_rate_text_insufficient");
  } else if (user.low) {
    rateText = t("response_rate_text_low");
  } else if (user.some) {
    rateText = t("response_rate_text_some");
  } else if (user.most) {
    rateText = t("response_rate_text_most");
  } else if (user.almostAll) {
    rateText = t("response_rate_text_almost_all");
  }

  return <>{rateText}</>;
};

export const ResponseRateLabel = ({ user }: Props) => {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation(PROFILE);
  const duration = (seconds: number | undefined) =>
    localizeDuration(Temporal.Duration.from({ seconds: seconds ?? 0 }), locale);

  let text: string | undefined;
  if (user.insufficientData) {
    text = t("response_summary.insufficient");
  } else if (user.low) {
    text = t("response_summary.low");
  } else if (user.some) {
    text = t("response_summary.some", { p33: duration(user.some.responseTimeP33?.seconds) });
  } else if (user.most) {
    text = t("response_summary.most", {
      p33: duration(user.most.responseTimeP33?.seconds),
      p66: duration(user.most.responseTimeP66?.seconds),
    });
  } else if (user.almostAll) {
    text = t("response_summary.almost_all", {
      p33: duration(user.almostAll.responseTimeP33?.seconds),
      p66: duration(user.almostAll.responseTimeP66?.seconds),
    });
  }
  if (!text) return null;

  return (
    <StyledSummaryLine>
      <ChatBubbleOutlined fontSize="small" aria-hidden />
      {text}
    </StyledSummaryLine>
  );
};

/** Where you'd sleep, how many guests, last-minute: the hosting essentials, for someone who can or may host. */
export const HomeSummaryLine = ({ user }: Props) => {
  const { t } = useTranslation(PROFILE);
  if (user.hostingStatus === HostingStatus.HOSTING_STATUS_CANT_HOST) return null;

  const parts = [
    user.sleepingArrangement !== SleepingArrangement.SLEEPING_ARRANGEMENT_UNKNOWN &&
      sleepingArrangementLabelsShort(t)[user.sleepingArrangement],
    user.maxGuests?.value && t("profile:home_summary_guests", { count: user.maxGuests.value }),
    // from the profile translations, which load wherever a profile shows
    user.lastMinute?.value && t("profile:home_info_headings.last_minute"),
  ].filter((part): part is string => !!part);
  if (!parts.length) return null;

  return <StyledSummaryLine>{parts.join(" · ")}</StyledSummaryLine>;
};

// a centred grey line in the profile header, under hosting and meetup status
export const StyledSummaryLine = styled("div")(({ theme }) => ({
  // 13px, as in the design (the theme's body2 is 12px)
  fontSize: "0.8125rem",
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  gap: theme.spacing(0.5),
  textAlign: "center",
  marginTop: theme.spacing(1),
  color: "var(--mui-palette-text-secondary)",
  "& svg": { flexShrink: 0 },
}));

const StyledContainer = styled("div")(() => ({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
}));

const styledIcon = <C extends React.ComponentType<React.ComponentProps<C>>>(component: C) => {
  return styled(component)(() => ({
    margin: theme.spacing(0.5),
    alignSelf: "center",
  }));
};

const StyledCheckCircleIcon = styledIcon(CheckCircleIcon);
const StyledErrorIcon = styledIcon(ErrorIcon);

const AgeAndGenderRenderer = ({ user }: Props) => {
  const { birthdateVerificationStatus, genderVerificationStatus, age, gender, pronouns } = user;
  const { t } = useTranslation(PROFILE);

  const getBirthdateVerificationIcon = (status: BirthdateVerificationStatus) => {
    switch (status) {
      case BirthdateVerificationStatus.BIRTHDATE_VERIFICATION_STATUS_VERIFIED:
        return (
          <Tooltip title={t("heading.age_verification_verified")}>
            <StyledCheckCircleIcon color="primary" data-testid="check-circle-icon" fontSize="inherit" />
          </Tooltip>
        );
      case BirthdateVerificationStatus.BIRTHDATE_VERIFICATION_STATUS_MISMATCH:
        return (
          <Tooltip title={t("heading.age_verification_mismatch")}>
            <StyledErrorIcon color="error" data-testid="error-icon" fontSize="inherit" />
          </Tooltip>
        );
      default:
        return <>&nbsp;</>;
    }
  };

  const getGenderVerificationIcon = (status: GenderVerificationStatus) => {
    switch (status) {
      case GenderVerificationStatus.GENDER_VERIFICATION_STATUS_VERIFIED:
        return (
          <Tooltip title={t("heading.gender_verification_verified")}>
            <StyledCheckCircleIcon color="primary" data-testid="check-circle-icon" fontSize="inherit" />
          </Tooltip>
        );
      case GenderVerificationStatus.GENDER_VERIFICATION_STATUS_MISMATCH:
        return (
          <Tooltip title={t("heading.gender_verification_mismatch")}>
            <StyledErrorIcon color="error" data-testid="error-icon" fontSize="inherit" />
          </Tooltip>
        );
      default:
        return <>&nbsp;</>;
    }
  };
  return (
    <StyledContainer>
      <span>{age}</span>
      {getBirthdateVerificationIcon(birthdateVerificationStatus)}
      <span>/&nbsp;</span>
      <span>{gender}</span>
      {getGenderVerificationIcon(genderVerificationStatus)}
      {pronouns && <span>({pronouns.replace(/\s+/g, "")})</span>}
    </StyledContainer>
  );
};

export const AgeGenderLanguagesLabels = ({ user }: Props) => {
  const { t } = useTranslation(PROFILE);
  const { languages } = useLanguages();

  return (
    <>
      <LabelAndText label={t("heading.age_gender")} text={<AgeAndGenderRenderer user={user} />} />
      {languages && (
        <LabelAndText
          label={t("heading.languages_fluent")}
          text={
            user.languageAbilitiesList.map((ability) => languages[ability.code]).join(", ") ||
            t("languages_fluent_false")
          }
        />
      )}
    </>
  );
};

export const RemainingAboutLabels = ({ user }: Props) => {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([GLOBAL, COMMUNITIES, PROFILE]);
  return (
    <>
      <LabelAndText label={t("profile:heading.hometown")} text={user.hometown} />
      <LabelAndText label={t("profile:heading.occupation")} text={user.occupation} />
      <LabelAndText label={t("profile:heading.education")} text={user.education} />
      <LabelAndText
        label={t("profile:heading.joined")}
        text={
          user.joined
            ? localizeYearMonth(timestampToPlainDateTime(user.joined), locale, {
                capitalize: true,
              })
            : ""
        }
      />
    </>
  );
};
