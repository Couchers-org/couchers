import { SvgIconComponent } from "@mui/icons-material";
import { styled, Typography } from "@mui/material";
import { CouchIcon, LocationIcon, ReferenceIcon } from "components/Icons";
import { hostingStatusLabels, meetupStatusLabels } from "features/profile/constants";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { TFunction } from "i18next";
import { HostingStatus, MeetupStatus, User } from "proto/api_pb";

const Wrapper = styled("div")(({ theme }) => ({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: theme.spacing(0.75, 1.5),
}));

const StatusText = styled(Typography, {
  shouldForwardProp: (prop) => prop !== "isPositive",
})<{ isPositive: boolean }>(({ theme, isPositive }) => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(0.5),
  fontSize: "0.8125rem",
  fontWeight: 500,
  color: isPositive ? "var(--mui-palette-primary-dark)" : "var(--mui-palette-grey-600)",

  "& svg": {
    fontSize: "1rem",
    color: isPositive ? "var(--mui-palette-primary-main)" : "var(--mui-palette-grey-600)",
  },
}));

const generateReferenceText = (numberReferences: number, t: TFunction) => {
  if (numberReferences === 0) {
    return t("profile:reference_amounts.no_references");
  } else if (numberReferences < 100) {
    return t("profile:reference_amounts.count_references", {
      count: numberReferences,
    });
  } else {
    return t("profile:reference_amounts.hundred_or_more_references");
  }
};

const Status = ({ icon: Icon, isPositive, label }: { icon: SvgIconComponent; isPositive: boolean; label: string }) => (
  <StatusText isPositive={isPositive}>
    <Icon aria-hidden />
    {label}
  </StatusText>
);

const HostMeetupReferenceStatus = ({
  hostingStatus,
  meetupStatus,
  numberReferences,
}: {
  hostingStatus: User.AsObject["hostingStatus"];
  meetupStatus: User.AsObject["meetupStatus"];
  numberReferences: User.AsObject["numReferences"];
}) => {
  const { t } = useTranslation([PROFILE]);

  return (
    <Wrapper>
      <Status
        icon={CouchIcon}
        isPositive={hostingStatus === HostingStatus.HOSTING_STATUS_CAN_HOST}
        label={hostingStatusLabels(t)[hostingStatus]}
      />
      <Status
        icon={LocationIcon}
        isPositive={meetupStatus === MeetupStatus.MEETUP_STATUS_WANTS_TO_MEETUP}
        label={meetupStatusLabels(t)[meetupStatus]}
      />
      <StatusText isPositive={false}>
        {numberReferences === 0 ? <span aria-hidden>🐣</span> : <ReferenceIcon aria-hidden />}
        {generateReferenceText(numberReferences, t)}
      </StatusText>
    </Wrapper>
  );
};

export default HostMeetupReferenceStatus;
