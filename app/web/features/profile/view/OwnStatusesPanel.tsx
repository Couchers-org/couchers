import { FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, styled } from "@mui/material";
import Button from "components/Button";
import PublicTripFormDialog from "features/publicTrips/PublicTripFormDialog";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { HostingStatus, MeetupStatus } from "proto/api_pb";
import { useEffect, useState } from "react";

import { hostingStatusLabels, meetupStatusLabels } from "../constants";

const StyledGroups = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(2),
}));

const HOSTING_OPTIONS = [
  HostingStatus.HOSTING_STATUS_CAN_HOST,
  HostingStatus.HOSTING_STATUS_MAYBE,
  HostingStatus.HOSTING_STATUS_CANT_HOST,
];
const MEETUP_OPTIONS = [
  MeetupStatus.MEETUP_STATUS_WANTS_TO_MEETUP,
  MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP,
  MeetupStatus.MEETUP_STATUS_DOES_NOT_WANT_TO_MEETUP,
];

/** Your hosting and meetup status as two lists of options, saved together with Save; closing drops the changes. */
export default function OwnStatusesPanel({
  open,
  onClose,
  hostingStatus,
  meetupStatus,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  hostingStatus: HostingStatus;
  meetupStatus: MeetupStatus;
  onSave: (change: { hostingStatus?: HostingStatus; meetupStatus?: MeetupStatus }) => void;
}) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  const hostingLabels = hostingStatusLabels(t);
  const meetupLabels = meetupStatusLabels(t);
  const titleId = "own-statuses-title";
  const [hostingDraft, setHostingDraft] = useState(hostingStatus);
  const [meetupDraft, setMeetupDraft] = useState(meetupStatus);

  // start from the saved statuses each time the panel opens
  useEffect(() => {
    if (open) {
      setHostingDraft(hostingStatus);
      setMeetupDraft(meetupStatus);
    }
  }, [open, hostingStatus, meetupStatus]);

  const save = () => {
    onSave({
      ...(hostingDraft !== hostingStatus && { hostingStatus: hostingDraft }),
      ...(meetupDraft !== meetupStatus && { meetupStatus: meetupDraft }),
    });
    onClose();
  };

  return (
    <PublicTripFormDialog
      open={open}
      onClose={onClose}
      titleId={titleId}
      title={t("profile:own_statuses_panel.title")}
      actions={<Button onClick={save}>{t("global:save")}</Button>}
    >
      <StyledGroups>
        <FormControl>
          <FormLabel id="own-hosting-status">{t("profile:edit_profile_headings.hosting_status")}</FormLabel>
          <RadioGroup
            aria-labelledby="own-hosting-status"
            value={hostingDraft}
            onChange={(event) => setHostingDraft(Number(event.target.value) as HostingStatus)}
          >
            {HOSTING_OPTIONS.map((value) => (
              <FormControlLabel key={value} value={value} control={<Radio />} label={hostingLabels[value]} />
            ))}
          </RadioGroup>
        </FormControl>
        <FormControl>
          <FormLabel id="own-meetup-status">{t("profile:edit_profile_headings.meetup_status")}</FormLabel>
          <RadioGroup
            aria-labelledby="own-meetup-status"
            value={meetupDraft}
            onChange={(event) => setMeetupDraft(Number(event.target.value) as MeetupStatus)}
          >
            {MEETUP_OPTIONS.map((value) => (
              <FormControlLabel key={value} value={value} control={<Radio />} label={meetupLabels[value]} />
            ))}
          </RadioGroup>
        </FormControl>
      </StyledGroups>
    </PublicTripFormDialog>
  );
}
