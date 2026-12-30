import { Box, Typography } from "@mui/material";
import { useMediaQuery } from "@mui/system";
import Button from "components/Button";
import IconButton from "components/IconButton";
import { CloseIcon } from "components/Icons";
import { getRespondByDate, localizeRespondByDate } from "features/messages/requests/respondByDate";
import { useTranslation } from "i18n";
import { DASHBOARD } from "i18n/namespaces";
import Link from "next/link";
import { Reminder } from "proto/account_pb";
import { ReferenceType } from "proto/references_pb";
import {
  referenceTypeRoute,
  routeToEditProfile,
  routeToHostRequest,
  routeToLeaveReference,
  verificationRoute,
} from "routes";

import { theme } from "../../theme";

export default function ReminderItem({ reminder, onDismiss }: { reminder: Reminder.AsObject; onDismiss?: () => void }) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([DASHBOARD]);

  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  let title: string;
  let description: string;
  let buttonText: string;
  let href: string;

  if (reminder.respondToHostRequestReminder) {
    const { hostRequestId, surferUser, responseDeadline } = reminder.respondToHostRequestReminder;
    const name = surferUser?.name ?? "";
    const respondByDate = getRespondByDate(responseDeadline);
    title = t("reminder.respond_to_host_request.title", { name });
    description = respondByDate
      ? t("reminder.respond_to_host_request.description_with_deadline", {
          deadline_date: localizeRespondByDate(respondByDate, locale),
        })
      : t("reminder.respond_to_host_request.description", { name });
    buttonText = t("reminder.respond_to_host_request.button");
    href = routeToHostRequest(hostRequestId);
  } else if (reminder.writeReferenceReminder?.otherUser) {
    const { hostRequestId, otherUser, referenceType } = reminder.writeReferenceReminder;
    title = t("reminder.write_reference.title");
    description = t(
      referenceType === ReferenceType.REFERENCE_TYPE_SURFED
        ? "reminder.write_reference.description_surfed"
        : "reminder.write_reference.description_hosted",
      { name: otherUser.name },
    );
    buttonText = t("reminder.write_reference.button");
    href = routeToLeaveReference(referenceTypeRoute[referenceType], otherUser.userId, hostRequestId);
  } else if (reminder.confirmHostRequestReminder) {
    const { hostRequestId, hostUser } = reminder.confirmHostRequestReminder;
    const name = hostUser?.name ?? "";
    title = t("reminder.confirm_host_request.title", { name });
    description = t("reminder.confirm_host_request.description", { name });
    buttonText = t("reminder.confirm_host_request.button");
    href = routeToHostRequest(hostRequestId);
  } else if (reminder.respondToPublicTripOfferReminder) {
    const { hostRequestId, hostUser } = reminder.respondToPublicTripOfferReminder;
    const name = hostUser?.name ?? "";
    title = t("reminder.respond_to_public_trip_offer.title", { name });
    description = t("reminder.respond_to_public_trip_offer.description", { name });
    buttonText = t("reminder.respond_to_public_trip_offer.button");
    href = routeToHostRequest(hostRequestId);
  } else if (reminder.confirmPublicTripOfferReminder) {
    const { hostRequestId, surferUser } = reminder.confirmPublicTripOfferReminder;
    const name = surferUser?.name ?? "";
    title = t("reminder.confirm_public_trip_offer.title", { name });
    description = t("reminder.confirm_public_trip_offer.description", { name });
    buttonText = t("reminder.confirm_public_trip_offer.button");
    href = routeToHostRequest(hostRequestId);
  } else if (reminder.completeMyHomeReminder) {
    title = t("reminder.complete_my_home.title");
    description = t("reminder.complete_my_home.description");
    buttonText = t("reminder.complete_my_home.button");
    href = routeToEditProfile("home");
  } else if (reminder.completeProfileReminder) {
    title = t("reminder.complete_profile.title");
    description = t("reminder.complete_profile.description");
    buttonText = t("reminder.complete_profile.button");
    href = routeToEditProfile();
  } else if (reminder.completeVerificationReminder) {
    title = t("reminder.strong_verification.title");
    description = t("reminder.strong_verification.description");
    buttonText = t("reminder.strong_verification.button");
    href = verificationRoute;
  } else {
    return null;
  }

  return (
    <Box
      sx={{
        backgroundColor: "background.paper",
        border: "1px solid var(--mui-palette-divider)",
        borderRadius: "18px",

        "& > .MuiButton-root": { alignSelf: "flex-start", maxWidth: "100%" },
        padding: isMobile ? "14px" : "24px",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: "6px",
        }}
      >
        <Typography variant={isMobile ? "h4" : "h3"} sx={{ fontWeight: 800, flexGrow: 1 }}>
          {title}
        </Typography>
        {onDismiss && (
          <IconButton
            aria-label={t("reminder.carousel_dismiss_button_a11y")}
            onClick={onDismiss}
            size="small"
            sx={{ marginTop: "-4px", marginRight: "-4px", flexShrink: 0 }}
          >
            <CloseIcon />
          </IconButton>
        )}
      </Box>

      <Typography
        sx={{
          flexGrow: 1,
          marginBottom: isMobile ? "10px" : "18px",
          fontSize: ".875rem",
          color: "text.secondary",
        }}
      >
        {description}
      </Typography>

      <Button
        component={Link}
        href={href}
        variant="contained"
        size={isMobile ? "small" : "medium"}
        sx={{
          fontWeight: 700,
        }}
      >
        {buttonText}
      </Button>
    </Box>
  );
}
