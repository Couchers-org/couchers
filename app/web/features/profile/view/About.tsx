import { ExpandMoreRounded } from "@mui/icons-material";
import { Button, Collapse, styled, Typography } from "@mui/material";
import Divider from "components/Divider";
import Markdown from "components/Markdown";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { User } from "proto/api_pb";
import { useState } from "react";
import { ComposableMap, Geographies, Geography } from "react-simple-maps";

import { useRegions } from "../hooks/useRegions";
import ProfilePhotoGallery from "./ProfilePhotoGallery";
import { AgeGenderLanguagesLabels, RemainingAboutLabels } from "./userLabels";

interface AboutProps {
  user: User.AsObject;
}

export const ProfileSection = styled("section")(({ theme }) => ({
  backgroundColor: "var(--mui-palette-grey-50)",
  borderRadius: 24,
  padding: theme.spacing(3, 3.5),
  marginBottom: theme.spacing(2),
  overflowWrap: "anywhere",
  "& h2": { marginBottom: theme.spacing(1.5), fontSize: "1.375rem" },
  "& p": { marginBlock: theme.spacing(0.5), lineHeight: 1.65 },
  [theme.breakpoints.down("sm")]: { padding: theme.spacing(2.5) },
}));

const StyledDivider = styled(Divider)(({ theme }) => ({
  marginTop: theme.spacing(3),
}));

export default function About({ user }: AboutProps) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  const { regions } = useRegions();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      {!!user.profileGalleryId && <ProfilePhotoGallery galleryId={user.profileGalleryId} />}
      <ProfileSection>
        <Typography variant="h2" sx={{ "&&": { fontSize: { xs: "1.625rem", md: "2rem" } } }}>
          {t("profile:introduction", { name: user.name })}
        </Typography>
        {user.aboutMe && <Markdown source={user.aboutMe} />}
        {user.thingsILike && (
          <div aria-label={t("profile:heading.hobbies_section")} style={{ color: "var(--mui-palette-primary-main)" }}>
            <Markdown source={user.thingsILike} />
          </div>
        )}
        <Button
          sx={{ mt: 1, marginInlineStart: -1.5 }}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          endIcon={<ExpandMoreRounded sx={{ transform: expanded ? "rotate(180deg)" : undefined }} />}
        >
          {expanded ? t("profile:less_about_me") : t("profile:more_about_me")}
        </Button>
        <Collapse in={expanded}>
          <Typography variant="h2">{t("profile:heading.overview_section")}</Typography>
          <AgeGenderLanguagesLabels user={user} />
          <RemainingAboutLabels user={user} />
          <StyledDivider />
          {user.additionalInformation && (
            <>
              <Typography variant="h2">{t("profile:heading.additional_information_section")}</Typography>
              <Markdown source={user.additionalInformation} />
              <StyledDivider />
            </>
          )}
          <Typography variant="h2">{t("profile:heading.travel_section")}</Typography>
          <Typography variant="body1">
            {regions && user.regionsVisitedList.length > 0
              ? user.regionsVisitedList.map((country) => regions[country]).join(`, `)
              : t("profile:regions_empty_state")}
          </Typography>
          <StyledDivider />
          <Typography variant="h2">{t("profile:heading.lived_section")}</Typography>
          <Typography variant="body1">
            {regions && user.regionsLivedList.length > 0
              ? user.regionsLivedList.map((country) => regions[country]).join(`, `)
              : t("profile:regions_empty_state")}
          </Typography>
          <StyledDivider />
          <Typography variant="h2">{t("profile:heading.map_section")}</Typography>
          {expanded && (
            <ComposableMap projection="geoEqualEarth">
              <Geographies geography={"/regions.json"}>
                {({ geographies }) =>
                  geographies.map((geo) => {
                    let color = "var(--mui-palette-grey-200)";

                    if (regions && typeof geo.id === "string") {
                      if (user.regionsLivedList.includes(geo.id)) {
                        color = "var(--mui-palette-primary-main)";
                      } else if (user.regionsVisitedList.includes(geo.id)) {
                        color = "var(--mui-palette-secondary-main)";
                      }
                    }
                    return <Geography key={geo.rsmKey} geography={geo} fill={color} />;
                  })
                }
              </Geographies>
            </ComposableMap>
          )}
        </Collapse>
      </ProfileSection>
    </>
  );
}
