import Button from "components/Button";
import { ChatBubbleIcon } from "components/Icons";
import ProfileIncompleteDialog from "components/ProfileIncompleteDialog/ProfileIncompleteDialog";
import useAccountInfo from "features/auth/useAccountInfo";
import useMessageUser from "features/profile/hooks/useMessageUser";
import { useTranslation } from "i18n";
import { PROFILE } from "i18n/namespaces";
import { User } from "proto/api_pb";
import { useState } from "react";

export default function MessageUserButton({
  user,
  setMutationError,
  setIsMessaging,
}: {
  user: User.AsObject;
  setMutationError: (value: string) => void;
  setIsMessaging: (value: boolean) => void;
}) {
  const { t } = useTranslation(PROFILE);
  const { mutate, isPending } = useMessageUser({
    userId: user.userId,
    setMutationError,
    setIsMessaging,
  });

  const [showCantMessageDialog, setShowCantMessageDialog] = useState<boolean>(false);

  const { data: accountInfo, isLoading: isAccountInfoLoading } = useAccountInfo();

  const onClick = () => {
    if (!accountInfo?.profileComplete) {
      setShowCantMessageDialog(true);
    } else {
      mutate();
    }
  };

  return (
    <>
      <ProfileIncompleteDialog
        open={showCantMessageDialog}
        onClose={() => setShowCantMessageDialog(false)}
        attempted_action="send_message"
      />
      <Button
        variant="outlined"
        aria-label={t("actions.message_label")}
        title={t("actions.message_label")}
        sx={{ minWidth: 46, width: 46, height: 46, padding: 0 }}
        loading={isPending}
        onClick={onClick}
        disabled={isAccountInfoLoading}
      >
        <ChatBubbleIcon fontSize="small" />
      </Button>
    </>
  );
}
