import { Box, styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import Button from "components/Button";
import ConfirmationDialogWrapper from "components/ConfirmationDialogWrapper";
import useAccountInfo from "features/auth/useAccountInfo";
import { Timestamp } from "google-protobuf/google/protobuf/timestamp_pb";
import { useTranslation } from "i18n";
import { GLOBAL, MESSAGES } from "i18n/namespaces";
import { HostPool } from "proto/api_pb";
import { HostRequestStatus } from "proto/messages_pb";

import FieldButton from "./FieldButton";
import { StyledBanner } from "./HostRequestStatusBanner";
import { getRespondByDate, getResponseWindowDays, localizeRespondByDate } from "./respondByDate";

const StyledCard = styled(Box)(({ theme }) => ({
  background: "var(--mui-palette-grey-50)",
  borderRadius: theme.shape.borderRadius * 2,
  padding: theme.spacing(2),
  display: "flex",
  flexDirection: "column",
  gap: theme.spacing(1.5),
  alignSelf: "flex-start",
  [theme.breakpoints.up("md")]: {
    // Same cap as message bubbles, so the card doesn't stretch across the whole thread
    maxWidth: "min(70%, 36rem)",
  },
}));

const StyledButtonRow = styled(Box)(({ theme }) => ({
  display: "flex",
  flexWrap: "wrap",
  gap: theme.spacing(1),
  justifyContent: "flex-end",
}));

function NewHostTip({ responseWindowDays }: { responseWindowDays?: number }) {
  const { t } = useTranslation([MESSAGES]);
  const { data: accountInfo } = useAccountInfo();

  if (accountInfo?.hostPool !== HostPool.HOST_POOL_NEWBIE || !responseWindowDays) return null;

  return (
    <Alert
      severity="info"
      sx={{
        marginBottom: 0,
        alignItems: "center",
        "& .MuiAlert-icon, & .MuiAlert-message": { paddingY: 0.5 },
      }}
    >
      {t("messages:respond_box_new_host_tip", { count: responseWindowDays })}
    </Alert>
  );
}

function WithdrawOfferButton({
  isLoading,
  onConfirm,
  name,
}: {
  isLoading: boolean;
  onConfirm: () => void;
  name?: string;
}) {
  const { t } = useTranslation([MESSAGES]);
  return (
    <ConfirmationDialogWrapper
      title={t("messages:withdraw_invitation_dialog_title")}
      message={t("messages:withdraw_invitation_dialog_message", { name })}
      confirmButtonLabel={t("messages:withdraw_invitation_dialog_confirm_button")}
      cancelButtonLabel={t("messages:withdraw_invitation_dialog_dismiss_button")}
      onConfirm={onConfirm}
    >
      {(setIsOpen) => (
        <FieldButton isLoading={isLoading} callback={() => setIsOpen(true)} variant="outlined">
          {t("messages:withdraw_invitation_button")}
        </FieldButton>
      )}
    </ConfirmationDialogWrapper>
  );
}

function CancelAcceptedOfferButton({
  isLoading,
  onConfirm,
  name,
}: {
  isLoading: boolean;
  onConfirm: () => void;
  name?: string;
}) {
  const { t } = useTranslation([MESSAGES]);
  return (
    <ConfirmationDialogWrapper
      title={t("messages:cancel_accepted_invitation_stay_dialog_title", { name })}
      message={t("messages:cancel_accepted_invitation_stay_dialog_message", { name })}
      confirmButtonLabel={t("messages:cancel_accepted_invitation_stay_dialog_confirm_button")}
      cancelButtonLabel={t("messages:cancel_accepted_invitation_stay_dialog_dismiss_button")}
      onConfirm={onConfirm}
    >
      {(setIsOpen) => (
        <Button variant="text" size="small" color="primary" onClick={() => setIsOpen(true)} loading={isLoading}>
          {t("messages:cancel_accepted_invitation_stay_button")}
        </Button>
      )}
    </ConfirmationDialogWrapper>
  );
}

// Public-trip offers: the traveller accepts/declines (and can cancel their stay after
// accepting, which is sent as a decline); the offering host can
// confirm once accepted, and withdraw at any point.
function OfferRespondButtons({
  isHost,
  status,
  isLoading,
  handleStatus,
  name,
}: {
  isHost: boolean;
  status: HostRequestStatus;
  isLoading: boolean;
  handleStatus: (status: HostRequestStatus) => () => void;
  name?: string;
}) {
  const { t } = useTranslation([MESSAGES, GLOBAL]);
  const isAccepted = status === HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED;
  const isConfirmed = status === HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED;

  // Traveller (the trip owner) accepts or declines the offer.
  if (!isHost) {
    if (status === HostRequestStatus.HOST_REQUEST_STATUS_PENDING) {
      return (
        <StyledCard>
          <div>
            <Typography variant="subtitle2">{t("messages:invitation_respond_box_title", { name })}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t("messages:invitation_respond_box_description", { name })}
            </Typography>
          </div>
          <StyledButtonRow>
            <FieldButton
              isLoading={isLoading}
              callback={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_DECLINED)}
              variant="outlined"
            >
              {t("messages:close_request_button_text")}
            </FieldButton>
            <FieldButton callback={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED)} isLoading={isLoading}>
              {t("global:accept")}
            </FieldButton>
          </StyledButtonRow>
        </StyledCard>
      );
    }
    if (isAccepted || isConfirmed) {
      return (
        <StyledBanner>
          <Typography variant="body2">{t("messages:invitation_accept_confirmation", { name })}</Typography>
          <CancelAcceptedOfferButton
            isLoading={isLoading}
            onConfirm={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_DECLINED)}
            name={name}
          />
        </StyledBanner>
      );
    }
    return null;
  }

  // Offering host: withdraw while pending, confirm (or withdraw) once accepted,
  // and still withdraw after confirming.
  if (status === HostRequestStatus.HOST_REQUEST_STATUS_PENDING) {
    return (
      <StyledCard>
        <div>
          <Typography variant="subtitle2">{t("messages:invitation_sent_box_title")}</Typography>
          <Typography variant="body2" color="text.secondary">
            {t("messages:invitation_sent_box_description", { name })}
          </Typography>
        </div>
        <StyledButtonRow>
          <WithdrawOfferButton
            isLoading={isLoading}
            onConfirm={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED)}
            name={name}
          />
        </StyledButtonRow>
      </StyledCard>
    );
  }
  if (isConfirmed) {
    return (
      <StyledCard>
        <div>
          <Typography variant="subtitle2">{t("messages:invitation_host_confirmed_box_title", { name })}</Typography>
          <Typography variant="body2" color="text.secondary">
            {t("messages:invitation_host_confirmed_box_description", { name })}
          </Typography>
        </div>
        <StyledButtonRow>
          <WithdrawOfferButton
            isLoading={isLoading}
            onConfirm={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED)}
            name={name}
          />
        </StyledButtonRow>
      </StyledCard>
    );
  }
  if (isAccepted) {
    return (
      <StyledCard>
        <div>
          <Typography variant="subtitle2">{t("messages:invitation_host_accepted_box_title", { name })}</Typography>
          <Typography variant="body2" color="text.secondary">
            {t("messages:invitation_host_accepted_box_description")}
          </Typography>
        </div>
        <StyledButtonRow>
          <WithdrawOfferButton
            isLoading={isLoading}
            onConfirm={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED)}
            name={name}
          />
          <FieldButton callback={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED)} isLoading={isLoading}>
            {t("messages:confirm_request_button_text")}
          </FieldButton>
        </StyledButtonRow>
      </StyledCard>
    );
  }
  return null;
}

export default function HostRequestRespondButtons({
  isHost,
  status,
  isLoading,
  handleStatus,
  name,
  isOffer = false,
  created,
  responseDeadline,
}: {
  isHost: boolean;
  status: HostRequestStatus;
  isLoading: boolean;
  handleStatus: (status: HostRequestStatus) => () => void;
  name?: string;
  isOffer?: boolean;
  created?: Timestamp.AsObject;
  responseDeadline?: Timestamp.AsObject;
}) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation([MESSAGES, GLOBAL]);

  if (isOffer) {
    return (
      <OfferRespondButtons
        isHost={isHost}
        status={status}
        isLoading={isLoading}
        handleStatus={handleStatus}
        name={name}
      />
    );
  }

  if (isHost) {
    if (status !== HostRequestStatus.HOST_REQUEST_STATUS_PENDING) return null;

    const respondByDate = getRespondByDate(responseDeadline);

    return (
      <StyledCard>
        <div>
          <Typography variant="subtitle2">{t("messages:respond_box_title")}</Typography>
          <Typography
            variant="body2"
            sx={{
              color: "text.secondary",
            }}
          >
            {respondByDate
              ? t("messages:respond_box_deadline_description", {
                  name,
                  deadline_date: localizeRespondByDate(respondByDate, locale),
                })
              : t("messages:respond_box_description", { name })}
          </Typography>
        </div>
        <NewHostTip responseWindowDays={getResponseWindowDays(created, responseDeadline)} />
        <StyledButtonRow>
          <FieldButton
            isLoading={isLoading}
            callback={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_DECLINED)}
            variant="outlined"
          >
            {t("messages:close_request_button_text")}
          </FieldButton>
          <FieldButton callback={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED)} isLoading={isLoading}>
            {t("global:accept")}
          </FieldButton>
        </StyledButtonRow>
      </StyledCard>
    );
  }

  if (status !== HostRequestStatus.HOST_REQUEST_STATUS_ACCEPTED) return null;

  return (
    <StyledCard>
      <div>
        <Typography variant="subtitle2">{t("messages:surfer_confirm_box_title", { name })}</Typography>
        <Typography
          variant="body2"
          sx={{
            color: "text.secondary",
          }}
        >
          {t("messages:surfer_confirm_box_description")}
        </Typography>
      </div>
      <StyledButtonRow>
        <ConfirmationDialogWrapper
          title={t("messages:cancel_request_dialog_title")}
          message={t("messages:cancel_request_dialog_message")}
          confirmButtonLabel={t("messages:cancel_request_dialog_confirm_button")}
          cancelButtonLabel={t("messages:cancel_request_dialog_dismiss_button")}
          onConfirm={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_CANCELLED)}
        >
          {(setIsOpen) => (
            <FieldButton isLoading={isLoading} callback={() => setIsOpen(true)} variant="outlined">
              {t("messages:cancel_request_button")}
            </FieldButton>
          )}
        </ConfirmationDialogWrapper>
        <FieldButton callback={handleStatus(HostRequestStatus.HOST_REQUEST_STATUS_CONFIRMED)} isLoading={isLoading}>
          {t("messages:confirm_request_button_text")}
        </FieldButton>
      </StyledButtonRow>
    </StyledCard>
  );
}
