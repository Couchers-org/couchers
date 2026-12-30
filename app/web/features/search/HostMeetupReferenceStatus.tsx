import { styled, Typography } from "@mui/material";
import { hostingStatusLabels, meetupStatusLabels } from "features/profile/constants";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { TFunction } from "i18next";
import { HostingStatus, MeetupStatus, User } from "proto/api_pb";

const Wrapper = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "baseline",
  flexWrap: "wrap",
  columnGap: theme.spacing(1.5),
  rowGap: theme.spacing(0.5),
  marginTop: theme.spacing(1.25),
  color: "var(--mui-palette-text-secondary)",
  "& > *": { fontSize: ".8125rem" },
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
      <Typography
        component="span"
        sx={{
          fontWeight: 500,
          color: hostingStatus === HostingStatus.HOSTING_STATUS_CAN_HOST ? "success.main" : "text.secondary",
        }}
      >
        {hostingStatusLabels(t)[hostingStatus]}
      </Typography>
      {meetupStatus !== MeetupStatus.MEETUP_STATUS_UNKNOWN && <span>{meetupStatusLabels(t)[meetupStatus]}</span>}
      <span>{generateReferenceText(numberReferences, t)}</span>
    </Wrapper>
  );
};

export default HostMeetupReferenceStatus;
