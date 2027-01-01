import { FormControl, FormControlLabel, FormLabel, Radio, RadioGroup, styled } from "@mui/material";
import Button from "components/Button";
import PublicTripFormDialog from "features/publicTrips/PublicTripFormDialog";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { HostingStatus, MeetupStatus } from "proto/api_pb";
import { Controller, useForm } from "react-hook-form";

import { hostingStatusLabels, meetupStatusLabels } from "../constants";

const StyledGroups = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(2),
}));

type StatusFields = { hostingStatus: HostingStatus; meetupStatus: MeetupStatus };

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
  onSave: (change: Partial<StatusFields>) => void;
}) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  const hostingLabels = hostingStatusLabels(t);
  const meetupLabels = meetupStatusLabels(t);
  const titleId = "own-statuses-title";
  const {
    control,
    handleSubmit,
    reset,
    formState: { dirtyFields },
  } = useForm<StatusFields>({ values: { hostingStatus, meetupStatus } });

  // closing without saving goes back to the saved statuses
  const close = () => {
    reset();
    onClose();
  };

  const save = handleSubmit((fields) => {
    onSave({
      ...(dirtyFields.hostingStatus && { hostingStatus: fields.hostingStatus }),
      ...(dirtyFields.meetupStatus && { meetupStatus: fields.meetupStatus }),
    });
    onClose();
  });

  return (
    <PublicTripFormDialog
      open={open}
      onClose={close}
      titleId={titleId}
      title={t("profile:own_statuses_panel.title")}
      actions={<Button onClick={save}>{t("global:save")}</Button>}
    >
      <StyledGroups>
        <FormControl>
          <FormLabel id="own-hosting-status">{t("profile:edit_profile_headings.hosting_status")}</FormLabel>
          <Controller
            control={control}
            name="hostingStatus"
            render={({ field }) => (
              <RadioGroup
                {...field}
                aria-labelledby="own-hosting-status"
                onChange={(_event, value) => field.onChange(Number(value))}
              >
                {HOSTING_OPTIONS.map((value) => (
                  <FormControlLabel key={value} value={value} control={<Radio />} label={hostingLabels[value]} />
                ))}
              </RadioGroup>
            )}
          />
        </FormControl>
        <FormControl>
          <FormLabel id="own-meetup-status">{t("profile:edit_profile_headings.meetup_status")}</FormLabel>
          <Controller
            control={control}
            name="meetupStatus"
            render={({ field }) => (
              <RadioGroup
                {...field}
                aria-labelledby="own-meetup-status"
                onChange={(_event, value) => field.onChange(Number(value))}
              >
                {MEETUP_OPTIONS.map((value) => (
                  <FormControlLabel key={value} value={value} control={<Radio />} label={meetupLabels[value]} />
                ))}
              </RadioGroup>
            )}
          />
        </FormControl>
      </StyledGroups>
    </PublicTripFormDialog>
  );
}
