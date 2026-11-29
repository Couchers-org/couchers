import { styled } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Alert from "components/Alert";
import Button from "components/Button";
import Datepicker from "components/Datepicker";
import TextField from "components/TextField";
import { dashboardKey, publicTripsBaseKey } from "features/queryKeys";
import { useTranslation } from "i18n";
import { GLOBAL, PUBLIC_TRIPS } from "i18n/namespaces";
import { useRouter } from "next/router";
import { useForm } from "react-hook-form";
import { routeToHostRequest } from "routes";
import { service } from "service";
import { Temporal } from "temporal-polyfill";
import { LocalDateRange, maxPlainDate } from "utils/date";
import { charsRemaining, publicTripOfferMinLength } from "utils/validation";

import PublicTripFormDialog from "./PublicTripFormDialog";

const DATE_FIELD_ID = "offer-to-host-dates";

interface FormValues {
  fromDate: Temporal.PlainDate | null;
  toDate: Temporal.PlainDate | null;
  text: string;
}

interface OfferToHostDialogProps {
  open: boolean;
  onClose: () => void;
  tripId: number;
  travelerName: string;
  tripDates: LocalDateRange;
}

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

export default function OfferToHostDialog({ open, onClose, tripId, travelerName, tripDates }: OfferToHostDialogProps) {
  const { t } = useTranslation([PUBLIC_TRIPS, GLOBAL]);
  const router = useRouter();
  const queryClient = useQueryClient();

  // The host can offer within the trip's window (shorten, not extend), and
  // never before the current date at the trip's location. The backend enforces these too.
  const currentDateAtTrip = Temporal.Now.plainDateISO(tripDates.timezone);
  const earliest = maxPlainDate(tripDates.from, currentDateAtTrip);

  const isWithinTrip = (date: Temporal.PlainDate | null) =>
    !date ||
    (Temporal.PlainDate.compare(date, earliest) >= 0 && Temporal.PlainDate.compare(date, tripDates.to) <= 0) ||
    t("publicTrips:offer_to_host_dialog.dates_out_of_range_error");

  const {
    control,
    getValues,
    handleSubmit,
    register,
    reset,
    trigger,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    // re-validates as you type once a field's been touched, so errors like the chars remaining stay live
    mode: "onTouched",
    defaultValues: {
      // not the trip's start if it's already begun, so the form never opens with a past date
      fromDate: earliest,
      toDate: tripDates.to,
      text: "",
    },
  });

  const watchFromDate = watch("fromDate");
  // check both dates as soon as one is picked, as each one's rules depend on the other; an empty one isn't flagged yet
  const checkPickedDates = () => trigger((["fromDate", "toDate"] as const).filter((name) => getValues(name)));
  const textCharsRemaining = charsRemaining(watch("text") ?? "", publicTripOfferMinLength);

  const {
    mutate,
    isPending,
    error,
    reset: resetMutation,
  } = useMutation({
    mutationFn: ({ fromDate, toDate, text }: FormValues) =>
      service.publicTrips.offerToHost({
        tripId,
        // Both are required by the form, so non-null at submit time.
        fromDate: fromDate!,
        toDate: toDate!,
        text,
      }),
    onSuccess: (hostRequestId) => {
      // Refetch trips so the card's viewerHostRequestId updates (the button
      // flips to "Already offered") next time the list is shown.
      queryClient.invalidateQueries({ queryKey: [publicTripsBaseKey] });
      queryClient.invalidateQueries({ queryKey: [dashboardKey] });
      reset();
      onClose();
      router.push(routeToHostRequest(hostRequestId));
    },
  });

  const handleClose = () => {
    reset();
    resetMutation();
    onClose();
  };

  const onSubmit = handleSubmit((data) => mutate(data));

  const titleId = "offer-to-host-dialog-title";
  const formId = "offer-to-host-form";

  const formBody = (
    <>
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
              minValue={earliest}
              maxValue={tripDates.to}
              rules={{
                required: t("publicTrips:create_edit_dialog.from_date.required_error"),
                validate: isWithinTrip,
                deps: ["toDate"],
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
              minValue={watchFromDate?.add({ days: 1 }) ?? earliest}
              maxValue={tripDates.to}
              rules={{
                required: t("publicTrips:create_edit_dialog.to_date.required_error"),
                validate: {
                  afterFrom: (toDate, { fromDate }) =>
                    !toDate ||
                    !fromDate ||
                    Temporal.PlainDate.compare(toDate, fromDate) > 0 ||
                    t("publicTrips:create_edit_dialog.to_date.not_after_from_error"),
                  withinTrip: isWithinTrip,
                },
              }}
            />
          </DateRow>
          <TextField
            id="offer-to-host-message"
            {...register("text", {
              required: t("publicTrips:offer_to_host_dialog.message.required_error"),
              validate: (value) => {
                const remaining = charsRemaining(value, publicTripOfferMinLength);
                return (
                  remaining === 0 || t("publicTrips:offer_to_host_dialog.message.chars_remaining", { count: remaining })
                );
              },
            })}
            label={t("publicTrips:offer_to_host_dialog.message.label")}
            placeholder={t("publicTrips:offer_to_host_dialog.message.placeholder")}
            minRows={6}
            multiline
            fullWidth
            error={!!errors.text}
            helperText={
              errors.text?.message
                ? errors.text.message
                : textCharsRemaining > 0
                  ? t("publicTrips:offer_to_host_dialog.message.chars_remaining", {
                      count: textCharsRemaining,
                    })
                  : ""
            }
          />
        </FieldStack>
      </form>
    </>
  );

  const cancelButton = (
    <Button variant="outlined" onClick={handleClose}>
      {t("global:cancel")}
    </Button>
  );
  const submitButton = (
    <Button type="submit" form={formId} loading={isPending}>
      {t("publicTrips:offer_to_host_dialog.submit_button")}
    </Button>
  );

  return (
    <PublicTripFormDialog
      open={open}
      onClose={handleClose}
      titleId={titleId}
      title={t("publicTrips:offer_to_host_dialog.title", { name: travelerName })}
      actions={
        <>
          {cancelButton}
          {submitButton}
        </>
      }
    >
      {formBody}
    </PublicTripFormDialog>
  );
}
