import { ButtonProps } from "@mui/material";
import Button from "components/Button";
import ProfileIncompleteDialog from "components/ProfileIncompleteDialog/ProfileIncompleteDialog";
import { doAntibot } from "features/antibot/antibot";
import useAccountInfo from "features/auth/useAccountInfo";
import { useProfileUser } from "features/profile/hooks/useProfileUser";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { HostingStatus } from "proto/api_pb";
import { useState } from "react";

/** Opens the host request form, or asks to finish your profile first. Disabled when the person can't host. */
export default function RequestToStayButton({
  setIsRequesting,
  sx,
}: {
  setIsRequesting: (value: boolean) => void;
  sx?: ButtonProps["sx"];
}) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  const user = useProfileUser();
  const disableHosting = user.hostingStatus === HostingStatus.HOSTING_STATUS_CANT_HOST;
  const [showCantRequestDialog, setShowCantRequestDialog] = useState(false);
  const { data: accountInfo, isLoading: isAccountInfoLoading } = useAccountInfo();

  const onClick = () => {
    doAntibot("host_request");
    if (!accountInfo?.profileComplete) {
      setShowCantRequestDialog(true);
    } else {
      setIsRequesting(true);
    }
  };

  return (
    <>
      <ProfileIncompleteDialog
        open={showCantRequestDialog}
        onClose={() => setShowCantRequestDialog(false)}
        attempted_action="send_request"
      />
      <Button onClick={onClick} disabled={isAccountInfoLoading || disableHosting} sx={sx}>
        {disableHosting ? t("global:hosting_status.cant_host") : t("profile:actions.request_to_stay")}
      </Button>
    </>
  );
}
