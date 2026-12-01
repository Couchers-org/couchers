import { DialogProps } from "@mui/material";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Alert from "components/Alert";
import Button from "components/Button";
import { Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from "components/Dialog";
import { eventKey } from "features/queryKeys";
import { RpcError } from "grpc-web";
import { useTranslation } from "i18n";
import { COMMUNITIES, GLOBAL } from "i18n/namespaces";
import { Event } from "proto/events_pb";
import React from "react";
import { service } from "service";

export default function StopRecurrenceDialog({ eventId, ...props }: DialogProps & { eventId: number }) {
  const { t } = useTranslation([GLOBAL, COMMUNITIES]);
  const queryClient = useQueryClient();
  const stopRecurrenceMutation = useMutation<Event.AsObject, RpcError, void>({
    mutationFn: () => service.events.updateEvent({ eventId, stopRecurrence: true, shouldNotify: false }),
    onSuccess: (updatedEvent) => {
      queryClient.setQueryData<Event.AsObject>(eventKey(eventId), updatedEvent);
      if (props.onClose) props.onClose({}, "escapeKeyDown");
    },
  });

  return (
    <Dialog {...props} aria-labelledby="stop-recurrence-dialog-title">
      <DialogTitle id="stop-recurrence-dialog-title">{t("communities:stop_recurrence_dialog.title")}</DialogTitle>
      <DialogContent>
        {stopRecurrenceMutation.error && <Alert severity="error">{stopRecurrenceMutation.error.message}</Alert>}
        <DialogContentText>{t("communities:stop_recurrence_dialog.message")}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button
          variant="outlined"
          onClick={() => (props.onClose ? props.onClose({}, "escapeKeyDown") : null)}
          loading={stopRecurrenceMutation.isPending}
        >
          {t("communities:stop_recurrence_dialog.keep_button")}
        </Button>
        <Button onClick={() => stopRecurrenceMutation.mutate()} loading={stopRecurrenceMutation.isPending}>
          {t("communities:stop_recurrence_dialog.confirm_button")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
