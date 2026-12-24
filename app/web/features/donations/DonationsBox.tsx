import { useFeatureValue } from "@growthbook/growthbook-react";
import {
  Divider,
  FormControl,
  FormControlLabel,
  FormControlLabelProps,
  FormHelperText,
  Radio,
  RadioGroup,
  styled,
  Typography,
} from "@mui/material";
import { useMutation } from "@tanstack/react-query";
import Alert from "components/Alert";
import Button from "components/Button";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import StyledLink from "components/StyledLink";
import { useBadges } from "features/badges/hooks";
import {
  DONATION_MIN_AMOUNT,
  DONATIONS_BOX_DEFAULT_VALUE_INDEX,
  PATRON_MIN_AMOUNT,
} from "features/donations/constants";
import useDonationAmounts from "features/donations/useDonationAmounts";
import { useFeatureFlagsReady } from "features/experimentation/FeatureFlagProvider";
import { RpcError } from "grpc-web";
import { Trans, useTranslation } from "i18n";
import { DONATIONS } from "i18n/namespaces";
import { getUSDSymbol, localizeUSD } from "i18n/numbers";
import { useRouter } from "next/router";
import { DonationFrequency } from "proto/donations_pb";
import React, { PropsWithChildren, useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { service } from "service";
import { theme } from "theme";

import PatronNote from "./PatronNote";

type Frequency = "monthly" | "yearly" | "one-time";

interface DonationFormData {
  amount: number;
  frequency: Frequency;
}

const SUB_GRID_ITEM_AMOUNT = 2;

const FREQUENCIES: Record<Frequency, DonationFrequency> = {
  monthly: DonationFrequency.DONATION_FREQUENCY_MONTHLY,
  yearly: DonationFrequency.DONATION_FREQUENCY_YEARLY,
  "one-time": DonationFrequency.DONATION_FREQUENCY_ONE_TIME,
};

const StyledForm = styled("form")(() => ({
  padding: theme.spacing(2),
  border: `2px solid var(--mui-palette-grey-200)`,
  borderRadius: theme.shape.borderRadius * 2,
  display: "flex",
  flexDirection: "column",
}));

const StyledFormGroup = styled(FormControl)(() => ({
  marginTop: theme.spacing(2),
  width: "100%",
}));

const StyledRadioGroup = styled(RadioGroup)(() => ({
  gridTemplateColumns: "repeat( auto-fit, minmax(100px, 1fr) )",
  gridAutoRows: "2.75rem",
  display: "grid",
  gap: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const RadioFormControlLabel = (props: Omit<FormControlLabelProps, "control">) => (
  <FormControlLabel {...props} control={<Radio />} />
);

const StyledLabelledRadioButton = styled(RadioFormControlLabel)(() => ({
  boxShadow: "initial",
  margin: 0,
  "&:hover > .MuiFormControlLabel-label": {
    border: `2px solid var(--mui-palette-primary-main)`,
    backgroundColor: "var(--mui-palette-background-paper)",
    color: "var(--mui-palette-primary-main)",
    transition: `color ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
  },
  "& > .MuiRadio-root": {
    position: "absolute",
    left: "-10000px",
  },
  "& > .MuiFormControlLabel-label": {
    color: "var(--mui-palette-grey-600)",
    fontWeight: 700,
    fontSize: theme.typography.button.fontSize,
    transition: `color ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
    justifyContent: "center",
    alignItems: "center",
    border: `2px solid var(--mui-palette-grey-200)`,
    borderRadius: "0.5rem",
    backgroundColor: "var(--mui-palette-grey-200)",
    margin: "initial",
    height: "100%",
    width: "100%",
    display: "flex",
  },
  "& > .Mui-checked ~.MuiFormControlLabel-label": {
    border: `2px solid var(--mui-palette-primary-main)`,
    backgroundColor: "var(--mui-palette-background-paper)",
  },
}));

const StyledPatronNote = styled(PatronNote)(() => ({
  marginBottom: theme.spacing(1),
}));

const StyledDivider = styled(Divider)(() => ({
  marginTop: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const StyledAmountGrid = styled("div")(() => ({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
  gridAutoRows: "2.75rem",
  gap: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const StyledAmountSubGrid = styled("div")(() => ({
  display: "grid",
  gridTemplateColumns: "repeat( auto-fit, minmax(72px, 1fr))",
  gap: theme.spacing(2),
}));

const PRIMARY_COLOR = "var(--mui-palette-primary-main)";

const StyledAmountButton = styled("button", {
  shouldForwardProp: (propName) => propName !== "isActive" && propName !== "accent",
})<{ isActive: boolean; accent: string }>(({ isActive, accent }) => ({
  boxShadow: "initial",
  color: "var(--mui-palette-grey-600)",
  cursor: "pointer",
  fontWeight: 700,
  fontSize: theme.typography.button.fontSize,
  transition: `color ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
  justifyContent: "center",
  alignItems: "center",
  border: `2px solid ${isActive ? accent : "var(--mui-palette-grey-200)"}`,
  borderRadius: "0.5rem",
  backgroundColor: isActive ? "var(--mui-palette-background-paper)" : "var(--mui-palette-grey-200)",
  margin: "initial",
  height: "100%",
  width: "100%",
  display: "flex",
  "&:hover": {
    border: `2px solid ${accent}`,
    backgroundColor: "var(--mui-palette-background-paper)",
    color: accent,
    transition: `color ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
  },
}));

const StyledAmountInputWrapper = styled("div", {
  shouldForwardProp: (propName) => propName !== "currencySymbol",
})<{ currencySymbol: string }>(({ currencySymbol }) => ({
  position: "relative",
  "&::before": {
    content: JSON.stringify(currencySymbol),
    position: "absolute",
    top: "50%",
    transform: "translateY(-50%)",
    left: theme.spacing(1),
    color: "var(--mui-palette-grey-600)",
    fontWeight: 700,
    fontSize: theme.typography.button.fontSize,
  },
}));

const StyledAmountInput = styled("input", {
  shouldForwardProp: (propName) => propName !== "isActive" && propName !== "accent" && propName !== "prefixLength",
})<{ isActive: boolean; accent: string; prefixLength: number }>(({ isActive, accent, prefixLength }) => ({
  width: "100%",
  height: "100%",
  border: `2px solid ${isActive ? accent : "var(--mui-palette-grey-200)"}`,
  // leave room for the currency prefix, which can be e.g. "$", "US$" or "USD"
  paddingLeft: `calc(${theme.spacing(1.5)} + ${prefixLength}ch)`,
  color: "var(--mui-palette-grey-600)",
  fontWeight: 700,
  fontSize: theme.typography.button.fontSize,
  "&&": {
    borderRadius: theme.shape.borderRadius * 2,
    boxShadow: "initial",
  },
  "&:hover": {
    border: `2px solid ${accent}`,
  },
  "&:focus-visible": {
    border: `2px solid ${accent}`,
    outline: "none",
    boxShadow: "none",
  },
}));

function AmountGrid(props: PropsWithChildren) {
  const children = React.Children.toArray(props.children);
  const subGrids = new Array(Math.ceil(children.length / SUB_GRID_ITEM_AMOUNT))
    .fill(0)
    .map((_, index) => (
      <StyledAmountSubGrid key={index}>
        {children.slice(index * SUB_GRID_ITEM_AMOUNT, (index + 1) * SUB_GRID_ITEM_AMOUNT)}
      </StyledAmountSubGrid>
    ));

  return <StyledAmountGrid>{subGrids}</StyledAmountGrid>;
}

const StyledSubmitButton = styled(Button)(() => ({
  backgroundColor: "var(--mui-palette-primary-main)",

  borderRadius: "0.5rem",
  boxShadow: "initial",
  height: "2.75rem",
  marginBottom: theme.spacing(2),
  "&:hover": {
    opacity: 0.4,
    backgroundColor: "var(--mui-palette-primary-main)",
  },
  "& .MuiButton-label": {
    color: "var(--mui-palette-background-paper)",
    transition: `color ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
  },
  color: "var(--mui-palette-background-paper)",
  fontWeight: 700,
  transition: `color ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
  alignSelf: "stretch",
}));

function getDefaultAmount(frequency: Frequency, amounts: number[], showPatronBadge: boolean) {
  return showPatronBadge && frequency === "yearly" && amounts.includes(PATRON_MIN_AMOUNT)
    ? PATRON_MIN_AMOUNT
    : amounts[DONATIONS_BOX_DEFAULT_VALUE_INDEX];
}

function DonationsForm() {
  const { t, i18n } = useTranslation(DONATIONS);
  const currencySymbol = getUSDSymbol(i18n.language);

  const donationAmounts = useDonationAmounts();
  const { badges } = useBadges();
  const showPatronBadge = useFeatureValue("show_patron_badge", false);
  const patronColor = showPatronBadge ? badges?.patron?.color : undefined;
  const initialFrequency: "monthly" | "yearly" = showPatronBadge ? "yearly" : "monthly";
  const getAccent = (amount: number) => (patronColor && amount >= PATRON_MIN_AMOUNT ? patronColor : PRIMARY_COLOR);

  const [isPredefinedAmount, setIsPredefinedAmount] = useState(true);
  const [amountChosen, setAmountChosen] = useState(false);

  const router = useRouter();
  const [success, setSuccess] = useState(false);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    if (router.isReady) {
      setSuccess(!!router.query["success"]);
      setCancelled(!!router.query["cancelled"]);
    }
  }, [router.isReady, router.query]);

  const {
    control,
    handleSubmit,
    reset: resetForm,
    setValue,
    formState: { errors },
  } = useForm<DonationFormData>({
    defaultValues: {
      amount: getDefaultAmount(initialFrequency, donationAmounts[initialFrequency], showPatronBadge),
      frequency: initialFrequency,
    },
  });

  const frequency = useWatch({ control, name: "frequency" });
  const amounts = frequency === "yearly" ? donationAmounts.yearly : donationAmounts.monthly;
  const defaultAmount = getDefaultAmount(frequency, amounts, showPatronBadge);

  // flags can arrive after the form has already picked its default amount
  useEffect(() => {
    if (!amountChosen) {
      setValue("amount", defaultAmount);
    }
  }, [amountChosen, defaultAmount, setValue]);

  const customAmountInput = useRef<HTMLInputElement>(null);

  const checkForValidAmount = (amount: number) => {
    if (!Number.isInteger(amount)) return false;
    if (amount < 1) return false;
    return true;
  };

  const {
    error,
    isPending,
    mutate: initiateDonation,
  } = useMutation<void, RpcError, DonationFormData>({
    mutationFn: async ({ amount, frequency }) => {
      if (!checkForValidAmount(amount)) {
        throw Error(t("donations_box.amount_validation_error"));
      }
      const source = router.query.utm_source as string;

      const sessionUrl = await service.donations.initiateDonation(amount, FREQUENCIES[frequency], source);

      // Redirect to Stripe Checkout
      window.location.href = sessionUrl;
    },

    onSuccess: () => {
      resetForm();
    },
  });

  const onSubmit = handleSubmit((data) => {
    initiateDonation(data);
  });

  const handleDonationAmountClick =
    ({ amount, onChange }: { amount: number; onChange: (...event: unknown[]) => void }) =>
    () => {
      if (customAmountInput.current) customAmountInput.current.value = "";
      onChange(amount);
      setIsPredefinedAmount(true);
      setAmountChosen(true);
    };

  const handleFrequencyChange = (value: Frequency, onChange: (...event: unknown[]) => void) => {
    onChange(value);
    setIsPredefinedAmount(true);
    setAmountChosen(false);
  };

  return (
    <StyledForm onSubmit={onSubmit}>
      {error && <Alert severity="error">{error.message}</Alert>}
      {success && <Alert severity="success">{t("donations_box.alert.success_message")}</Alert>}
      {cancelled && <Alert severity="warning">{t("donations_box.alert.warning_message")}</Alert>}
      <Typography variant="h3">{t("donations_box.title")}</Typography>
      <Controller
        control={control}
        name="frequency"
        rules={{
          required: t("donations_box.validation_message"),
        }}
        render={({ field }) => (
          <StyledFormGroup variant="standard">
            <StyledRadioGroup
              {...field}
              id="frequency"
              aria-label={t("donations_box.recurrence_aria_label")}
              name="frequency-radio"
              onChange={(_, value) => handleFrequencyChange(value as Frequency, field.onChange)}
              value={field.value}
            >
              <StyledLabelledRadioButton value="monthly" label={t("donations_box.monthly_button_label")} />
              <StyledLabelledRadioButton value="yearly" label={t("donations_box.yearly_button_label")} />
              <StyledLabelledRadioButton value="one-time" label={t("donations_box.one_time_button_label")} />
            </StyledRadioGroup>
            <FormHelperText error={!!errors?.frequency?.message}>{errors?.frequency?.message}</FormHelperText>
          </StyledFormGroup>
        )}
      />
      {showPatronBadge ? (
        <StyledPatronNote />
      ) : (
        <Typography variant="body2" gutterBottom>
          {t("donations_recurrence_explainer")}
        </Typography>
      )}
      <StyledDivider />
      <Controller
        name="amount"
        control={control}
        render={({ field }) => (
          <AmountGrid>
            {[
              ...amounts.map((value) => {
                return (
                  <StyledAmountButton
                    key={value}
                    type="button"
                    isActive={isPredefinedAmount && value === field.value}
                    accent={getAccent(value)}
                    onClick={handleDonationAmountClick({
                      amount: value,
                      onChange: field.onChange,
                    })}
                  >
                    {localizeUSD(value, i18n.language)}
                  </StyledAmountButton>
                );
              }),
              <StyledAmountInputWrapper key={"input"} currencySymbol={currencySymbol}>
                <StyledAmountInput
                  {...field}
                  isActive={!isPredefinedAmount}
                  prefixLength={currencySymbol.length}
                  accent={getAccent(Number(field.value))}
                  value={Number(field.value)}
                  ref={customAmountInput}
                  type="number"
                  min={DONATION_MIN_AMOUNT}
                  onChange={(e) => {
                    field.onChange(typeof e.target.valueAsNumber === "number" ? e.target.valueAsNumber : amounts[0]);
                    setIsPredefinedAmount(false);
                    setAmountChosen(true);
                  }}
                  id="amount"
                />
              </StyledAmountInputWrapper>,
            ]}
          </AmountGrid>
        )}
      />
      <Typography
        variant="body2"
        sx={{
          marginBottom: "16px",
        }}
      >
        <Trans
          t={t}
          i18nKey="donations_box.helper_text"
          components={{
            portalLink: (
              <StyledLink
                href="#"
                onClick={async (e) => {
                  e.preventDefault();
                  router.push(await service.donations.getDonationPortalLink());
                }}
              />
            ),
          }}
        />
      </Typography>
      <StyledSubmitButton type="submit" loading={isPending} onClick={onSubmit}>
        {t("donations_box.action_button_label")}
      </StyledSubmitButton>
    </StyledForm>
  );
}

export default function DonationsBox() {
  const featuresReady = useFeatureFlagsReady();

  // the form picks its defaults when it first renders, so it can't start before the flags are known
  return featuresReady ? <DonationsForm /> : <CenteredSpinner minHeight="20rem" />;
}
