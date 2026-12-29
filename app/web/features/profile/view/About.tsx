import { styled } from "@mui/material";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { User } from "proto/api_pb";
import { firstName } from "utils/names";

import ProfileDetails from "./ProfileDetails";
import ProfilePhotoGallery from "./ProfilePhotoGallery";
import { ProfileSectionTitle, ProfileText, ProfileTextSections } from "./ProfileSectionHeadings";
import ProfileTravel from "./ProfileTravel";

interface AboutProps {
  user: User.AsObject;
}

const StyledWrapper = styled("div")(({ theme }) => ({
  marginTop: theme.spacing(1),
}));

export default function About({ user }: AboutProps) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  return (
    <StyledWrapper>
      <ProfileSectionTitle>
        {t("profile:heading.about_section_title", { name: firstName(user.name) })}
      </ProfileSectionTitle>
      {user.aboutMe && <ProfileText source={user.aboutMe} large />}

      {!!user.profileGalleryId && <ProfilePhotoGallery galleryId={user.profileGalleryId} />}

      {/* the quick facts first, then the longer text */}
      <ProfileDetails user={user} />

      <ProfileTextSections
        sections={[
          { heading: t("profile:heading.hobbies_section"), source: user.thingsILike },
          { heading: t("profile:heading.additional_information_section"), source: user.additionalInformation },
        ]}
      />

      <ProfileTravel user={user} />
    </StyledWrapper>
  );
}
