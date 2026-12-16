import { Checkbox, FormControlLabel, styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import Button from "components/Button";
import Datepicker from "components/Datepicker";
import TextField from "components/TextField";
import { useCommunity } from "features/communities/hooks";
import { useTranslation } from "i18n";
import { GLOBAL, PUBLIC_TRIPS } from "i18n/namespaces";
import { useEffect } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { Temporal } from "temporal-polyfill";
import { charsRemaining, publicTripDescriptionMinLength } from "utils/validation";

import PublicTripFormDialog from "./PublicTripFormDialog";
import { PublicTrip, useCreatePublicTrip, useUpdatePublicTrip } from "./useListPublicTrips";

const DATE_FIELD_ID = "public-trip-dates";

const FieldStack = styled("div")(({ theme }) => ({
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(2),
}));

const DateRow = styled("div")(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(2),
  [theme.breakpoints.down("sm")]: {
    flexDirection: "column",
  },
}));

interface FormValues {
  fromDate: Temporal.PlainDate | null;
  toDate: Temporal.PlainDate | null;
  description: string;
  sameGenderOnly: boolean;
}

type PublicTripDialogProps = {
  open: boolean;
  onClose: () => void;
} & ({ mode: "create"; communityId: number; communityName: string } | { mode: "edit"; trip: PublicTrip });

const latestOf = (date: Temporal.PlainDate | undefined, other: Temporal.PlainDate) =>
  date && Temporal.PlainDate.compare(date, other) > 0 ? date : other;

export default function PublicTripDialog(props: PublicTripDialogProps) {
  const { open, onClose } = props;
  const { t } = useTranslation([PUBLIC_TRIPS, GLOBAL]);
  const isEdit = props.mode === "edit";

  const getDefaults = (): FormValues =>
    props.mode === "edit"
      ? {
          fromDate: props.trip.fromDate ? Temporal.PlainDate.from(props.trip.fromDate) : null,
          toDate: props.trip.toDate ? Temporal.PlainDate.from(props.trip.toDate) : null,
          description: props.trip.description,
          sameGenderOnly: props.trip.sameGenderOnly ?? false,
        }
      : {
          fromDate: null,
          toDate: null,
          description: "",
          sameGenderOnly: false,
        };

  const {
    control,
    getValues,
    handleSubmit,
    register,
    reset,
    trigger,
    formState: { errors },
  } = useForm<FormValues>({
    // re-validates as you type once a field's been touched, so errors like the chars remaining stay live
    mode: "onTouched",
    defaultValues: getDefaults(),
  });

  const tripKey = props.mode === "edit" ? props.trip.tripId : null;
  const tripFromDate = props.mode === "edit" ? props.trip.fromDate : null;
  const tripToDate = props.mode === "edit" ? props.trip.toDate : null;
  const tripDescription = props.mode === "edit" ? props.trip.description : null;
  const tripSameGenderOnly = props.mode === "edit" ? props.trip.sameGenderOnly : null;

  useEffect(() => {
    if (open) {
      reset(getDefaults());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tripKey, tripFromDate, tripToDate, tripDescription, tripSameGenderOnly]);

  const watchFromDate = useWatch({ control, name: "fromDate" });
  // check both dates as soon as one is picked, as each one's rules depend on the other; an empty one isn't flagged yet
  const checkPickedDates = () => trigger((["fromDate", "toDate"] as const).filter((name) => getValues(name)));
  // a trip that's already started can keep its arrival date, but it can't be moved into the past
  const originalFromDate = props.mode === "edit" && props.trip.fromDate ? props.trip.fromDate : null;
  const watchDescription = useWatch({ control, name: "description" }) ?? "";
  const descriptionCharsRemaining = charsRemaining(watchDescription, publicTripDescriptionMinLength);

  // PublicTrip proto only carries community_id, so fetch the community name in
  // edit mode. Hook is no-op when id is 0 (create mode already has the name).
  const { data: editCommunity } = useCommunity(props.mode === "edit" ? props.trip.communityId : 0);
  const communityName = props.mode === "create" ? props.communityName : editCommunity?.name;
  // an edited trip's "today" is where it is, as the backend checks it
  const today = Temporal.Now.plainDateISO((props.mode === "edit" && props.trip.timezone) || undefined);

  const handleSuccess = () => {
    if (!isEdit) reset();
    onClose();
  };

  // Both hooks are always called (rules of hooks); only the active one fires.
  const createMutation = useCreatePublicTrip(props.mode === "create" ? props.communityId : 0, handleSuccess);
  const updateMutation = useUpdatePublicTrip(handleSuccess);

  const { isPending, error, reset: resetMutation } = isEdit ? updateMutation : createMutation;

  const handleClose = () => {
    if (!isEdit) reset();
    resetMutation();
    onClose();
  };

  const onSubmit = handleSubmit(({ fromDate, toDate, description, sameGenderOnly }) => {
    if (!fromDate || !toDate) return;
    const payload = {
      fromDate,
      toDate,
      description,
      sameGenderOnly,
    };
    if (props.mode === "edit") {
      updateMutation.mutate({ tripId: props.trip.tripId, ...payload });
    } else {
      createMutation.mutate({ communityId: props.communityId, ...payload });
    }
  });

  const formId = isEdit ? "edit-public-trip-form" : "create-public-trip-form";
  const titleId = isEdit ? "edit-public-trip-dialog-title" : "create-public-trip-dialog-title";

  const title = isEdit
    ? t("publicTrips:create_edit_dialog.edit_title")
    : t("publicTrips:create_edit_dialog.create_title");

  return (
    <PublicTripFormDialog
      open={open}
      onClose={handleClose}
      titleId={titleId}
      title={title}
      actions={
        <>
          <Button variant="outlined" onClick={handleClose}>
            {t("global:cancel")}
          </Button>
          <Button type="submit" form={formId} loading={isPending}>
            {isEdit
              ? t("publicTrips:create_edit_dialog.edit_submit_button")
              : t("publicTrips:create_edit_dialog.create_submit_button")}
          </Button>
        </>
      }
    >
      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error.message}
        </Alert>
      )}
      <form id={formId} onSubmit={onSubmit} noValidate>
        <FieldStack>
          <DateRow>
            <Datepicker
              control={control}
              error={!!errors.fromDate}
              helperText={errors.fromDate?.message}
              id={`${DATE_FIELD_ID}-from`}
              label={t("publicTrips:create_edit_dialog.from_date.label")}
              name="fromDate"
              onPostChange={checkPickedDates}
              minValue={today}
              rules={{
                required: t("publicTrips:create_edit_dialog.from_date.required_error"),
                validate: (fromDate) =>
                  !fromDate ||
                  fromDate.toString() === originalFromDate ||
                  Temporal.PlainDate.compare(fromDate, today) >= 0 ||
                  t("publicTrips:create_edit_dialog.from_date.past_error"),
              }}
            />
            <Datepicker
              control={control}
              error={!!errors.toDate}
              helperText={errors.toDate?.message}
              id={`${DATE_FIELD_ID}-to`}
              label={t("publicTrips:create_edit_dialog.to_date.label")}
              name="toDate"
              onPostChange={checkPickedDates}
              minValue={latestOf(watchFromDate?.add({ days: 1 }), today)}
              rules={{
                required: t("publicTrips:create_edit_dialog.to_date.required_error"),
                validate: {
                  afterFrom: (toDate, { fromDate }) =>
                    !toDate ||
                    !fromDate ||
                    Temporal.PlainDate.compare(toDate, fromDate) > 0 ||
                    t("publicTrips:create_edit_dialog.to_date.not_after_from_error"),
                  // a started trip can be shortened, but not end in the past
                  notPast: (toDate) =>
                    !toDate ||
                    Temporal.PlainDate.compare(toDate, today) >= 0 ||
                    t("publicTrips:create_edit_dialog.to_date.past_error"),
                },
              }}
            />
          </DateRow>
          {communityName && (
            <Typography variant="body2">
              <Typography
                component="span"
                variant="inherit"
                sx={{
                  fontWeight: 600,
                }}
              >
                {t("publicTrips:create_edit_dialog.location_label")}
              </Typography>{" "}
              {communityName}
            </Typography>
          )}
          <Controller
            control={control}
            name="sameGenderOnly"
            render={({ field: { value, onChange } }) => (
              <div>
                <FormControlLabel
                  control={<Checkbox checked={value} onChange={onChange} />}
                  label={t("publicTrips:create_edit_dialog.same_gender_only.label")}
                />
                <Typography variant="body2" color="textSecondary" sx={{ pl: 4 }}>
                  {t("publicTrips:create_edit_dialog.same_gender_only.description")}
                </Typography>
              </div>
            )}
          />
          <TextField
            id="public-trip-description"
            {...register("description", {
              required: t("publicTrips:create_edit_dialog.description.required_error"),
              validate: (value) => {
                if (value.trim().length === 0) {
                  return t("publicTrips:create_edit_dialog.description.required_error");
                }
                const remaining = charsRemaining(value, publicTripDescriptionMinLength);
                return (
                  remaining === 0 ||
                  t("publicTrips:create_edit_dialog.description.chars_remaining", { count: remaining })
                );
              },
            })}
            label={t("publicTrips:create_edit_dialog.description.label")}
            placeholder={t("publicTrips:create_edit_dialog.description.placeholder")}
            multiline
            minRows={4}
            fullWidth
            error={!!errors.description}
            helperText={
              errors.description?.message
                ? errors.description.message
                : descriptionCharsRemaining > 0
                  ? t("publicTrips:create_edit_dialog.description.chars_remaining", {
                      count: descriptionCharsRemaining,
                    })
                  : ""
            }
          />
        </FieldStack>
      </form>
    </PublicTripFormDialog>
  );
}
