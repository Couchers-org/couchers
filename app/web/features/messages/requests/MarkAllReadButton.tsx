import { useMutation, useQueryClient } from "@tanstack/react-query";
import Button from "components/Button";
import { DoneAllIcon } from "components/Icons";
import Snackbar from "components/Snackbar";
import { messageFilterToRequest } from "features/messages/constants";
import { listNotificationsQueryKey, messageThreadsListKey, pingQueryKey } from "features/queryKeys";
import { useTranslation } from "i18n";
import { MESSAGES } from "i18n/namespaces";
import { MessageFilterType } from "routes";
import { service } from "service";

export type MarkAllReadType = Exclude<MessageFilterType, "archived">;

const labelKeyByType: Record<MarkAllReadType, string> = {
  all: "mark_all_read_button_text",
  unread: "mark_all_read_button_text",
  chats: "mark_all_read_button_text_chats",
  hosting: "mark_all_read_button_text_hosting",
  surfing: "mark_all_read_button_text_surfing",
  "public-trips": "mark_all_read_button_text_public_trips",
};

export default function MarkAllReadButton({ type }: { type: MarkAllReadType }) {
  const { t } = useTranslation(MESSAGES);
  const queryClient = useQueryClient();
  const markAll = useMutation({
    mutationFn: () => service.conversations.markAllThreadsSeen(messageFilterToRequest(type)),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: messageThreadsListKey() });
      // Invalidate ping to update badge counts in tabs
      queryClient.invalidateQueries({ queryKey: [pingQueryKey] });
      // MarkAllThreadsSeen also marks the chat notifications seen server-side, so the feed's
      // seen state goes stale otherwise (the single-thread views invalidate this too).
      queryClient.invalidateQueries({ queryKey: [listNotificationsQueryKey] });
    },
  });

  return (
    <>
      {markAll.error && <Snackbar severity="error">{markAll.error.message}</Snackbar>}

      <Button
        onClick={() => markAll.mutate()}
        loading={markAll.isPending}
        variant="text"
        size="small"
        title={t(labelKeyByType[type])}
        aria-label={t(labelKeyByType[type])}
        sx={{ color: "text.secondary", "&&": { minWidth: 40, width: 40, padding: 0, height: 40 } }}
      >
        <DoneAllIcon fontSize="small" />
      </Button>
    </>
  );
}
