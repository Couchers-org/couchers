import Button from "components/Button";
import IconButton from "components/IconButton";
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
  variant = "contained",
}: {
  user: User.AsObject;
  setMutationError: (value: string) => void;
  setIsMessaging: (value: boolean) => void;
  // "icon": a round outlined icon button, for the phone action bar where space is short
  variant?: "contained" | "outlined" | "icon";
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
      {variant === "icon" ? (
        <IconButton
          aria-label={t("actions.message_label")}
          loading={isPending}
          onClick={onClick}
          disabled={isAccountInfoLoading}
          color="primary"
          sx={{ flexShrink: 0, border: "1px solid var(--mui-palette-primary-main)" }}
        >
          <ChatBubbleIcon fontSize="small" />
        </IconButton>
      ) : (
        <Button loading={isPending} onClick={onClick} disabled={isAccountInfoLoading} variant={variant}>
          {t("actions.message_label")}
        </Button>
      )}
    </>
  );
}
