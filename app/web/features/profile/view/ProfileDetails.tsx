import { HomeOutlined, Language, Person, School, WorkOutlined } from "@mui/icons-material";
import { styled } from "@mui/material";
import { useLanguages } from "features/profile/hooks/useLanguages";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { User } from "proto/api_pb";
import { ReactNode } from "react";
import { firstName } from "utils/names";

import { ProfileFactBox, ProfileFactBoxTitle, ProfileFactRows } from "./ProfileFactBox";
import { AgeAndGenderRenderer } from "./userLabels";

// the icon sits in the dt, as a dl's row may only hold dt and dd
const StyledRow = styled("div")(({ theme }) => ({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: theme.spacing(0.75),
  "& dt": { display: "inline-flex", alignItems: "center", gap: theme.spacing(1.25), fontWeight: 700 },
  "& dt > svg": { flexShrink: 0, fontSize: 18, color: "var(--mui-palette-primary-main)" },
}));

function DetailRow({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <StyledRow>
      <dt>
        {icon}
        {label}
      </dt>
      <dd>{children}</dd>
    </StyledRow>
  );
}

/** Age and gender, languages, where they grew up, occupation and education, as one box of rows. */
export default function ProfileDetails({ user }: { user: User.AsObject }) {
  const { t } = useTranslation(PROFILE);
  const { languages } = useLanguages();

  return (
    <ProfileFactBox aria-labelledby="profile-details-title" sx={{ marginTop: 3 }}>
      <ProfileFactBoxTitle id="profile-details-title">
        {t("heading.details_box_title", { name: firstName(user.name) })}
      </ProfileFactBoxTitle>
      <ProfileFactRows>
        <DetailRow icon={<Person />} label={t("heading.age_gender")}>
          <AgeAndGenderRenderer user={user} />
        </DetailRow>
        {languages && (
          <DetailRow icon={<Language />} label={t("heading.languages_fluent")}>
            {user.languageAbilitiesList.map((ability) => languages[ability.code]).join(", ") ||
              t("languages_fluent_false")}
          </DetailRow>
        )}
        {/* the rest are optional, so left out when empty */}
        {user.hometown && (
          <DetailRow icon={<HomeOutlined />} label={t("heading.hometown")}>
            {user.hometown}
          </DetailRow>
        )}
        {user.occupation && (
          <DetailRow icon={<WorkOutlined />} label={t("heading.occupation")}>
            {user.occupation}
          </DetailRow>
        )}
        {user.education && (
          <DetailRow icon={<School />} label={t("heading.education")}>
            {user.education}
          </DetailRow>
        )}
      </ProfileFactRows>
    </ProfileFactBox>
  );
}
