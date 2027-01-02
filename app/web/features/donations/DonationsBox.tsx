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
import { ErrorIcon, InfoIcon } from "components/Icons";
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
import { getShortUSDSymbol, localizeUSD } from "i18n/numbers";
import { useRouter } from "next/router";
import { DonationFrequency } from "proto/donations_pb";
import React, { PropsWithChildren, useEffect, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { service } from "service";
import { theme } from "theme";

import PatronNote from "./PatronNote";

type Frequency = "monthly" | "yearly" | "one-time";

interface DonationFormData {
  // null when "Other" is selected but still empty
  amount: number | null;
  frequency: Frequency;
}

const SUB_GRID_ITEM_AMOUNT = 2;
const AMOUNT_BOX_HEIGHT = "2.75rem";
const AMOUNT_ERROR_ID = "amount-error";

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
  gap: theme.spacing(2),
  marginBottom: theme.spacing(2),
}));

const StyledAmountSubGrid = styled("div")(() => ({
  display: "grid",
  gridTemplateColumns: "repeat( auto-fit, minmax(72px, 1fr))",
  // keep the boxes' height when there's an error message under one of them
  alignItems: "start",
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
  height: AMOUNT_BOX_HEIGHT,
  width: "100%",
  display: "flex",
  "&:hover": {
    border: `2px solid ${accent}`,
    backgroundColor: "var(--mui-palette-background-paper)",
    color: accent,
    transition: `color ${theme.transitions.duration.short}ms ${theme.transitions.easing.easeInOut}`,
  },
}));

const StyledAmountInputWrapper = styled("div")(() => ({
  position: "relative",
  height: AMOUNT_BOX_HEIGHT,
}));

const StyledCurrencySymbol = styled("span", {
  shouldForwardProp: (propName) => propName !== "position" && propName !== "isFilled",
})<{ position: "before" | "after"; isFilled: boolean }>(({ position, isFilled }) => ({
  position: "absolute",
  top: "50%",
  transform: "translateY(-50%)",
  [position === "before" ? "left" : "right"]: theme.spacing(1.5),
  color: "var(--mui-palette-grey-600)",
  fontWeight: 700,
  fontSize: theme.typography.button.fontSize,
  pointerEvents: "none",
  // while the box is idle and empty, it shows its placeholder instead
  visibility: isFilled ? "visible" : "hidden",
  "input:focus ~ &": {
    visibility: "visible",
  },
}));

const StyledAmountInput = styled("input", {
  shouldForwardProp: (propName) =>
    propName !== "isActive" && propName !== "accent" && propName !== "symbolLength" && propName !== "symbolPosition",
})<{ isActive: boolean; accent: string; symbolLength: number; symbolPosition: "before" | "after" }>(
  ({ isActive, accent, symbolLength, symbolPosition }) => ({
    width: "100%",
    height: "100%",
    border: `2px solid ${isActive ? accent : "var(--mui-palette-grey-200)"}`,
    paddingInline: theme.spacing(1.5),
    // leave room for the currency sign, which can be longer than "$" in some languages
    [symbolPosition === "before" ? "paddingLeft" : "paddingRight"]: `calc(${theme.spacing(2)} + ${symbolLength}ch)`,
    color: "var(--mui-palette-grey-600)",
    fontWeight: 700,
    fontSize: theme.typography.button.fontSize,
    // the number spinners would overlap a currency sign on the right
    appearance: "textfield",
    "&::-webkit-inner-spin-button, &::-webkit-outer-spin-button": {
      appearance: "none",
      margin: 0,
    },
    "&::placeholder": {
      color: "inherit",
      opacity: 1,
    },
    "&:focus::placeholder": {
      opacity: 0,
    },
    "&:placeholder-shown:not(:focus)": {
      paddingInline: theme.spacing(1),
      textAlign: "center",
    },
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
  }),
);

const StyledIconText = styled("div")(() => ({
  display: "flex",
  alignItems: "center",
  gap: theme.spacing(1),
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
  minHeight: "2.75rem",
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
  const currencySymbol = getShortUSDSymbol(i18n.language);

  const donationAmounts = useDonationAmounts();
  const { badges } = useBadges();
  const showPatronBadge = useFeatureValue("show_patron_badge", false);
  const patronColor = showPatronBadge ? badges?.patron?.color : undefined;
  const initialFrequency: "monthly" | "yearly" = showPatronBadge ? "yearly" : "monthly";
  const getAccent = (amount: number) => (patronColor && amount >= PATRON_MIN_AMOUNT ? patronColor : PRIMARY_COLOR);

  const [isPredefinedAmount, setIsPredefinedAmount] = useState(true);
  const [customAmountText, setCustomAmountText] = useState("");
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
    setValue,
    clearErrors,
    formState: { errors },
  } = useForm<DonationFormData>({
    defaultValues: {
      amount: getDefaultAmount(initialFrequency, donationAmounts[initialFrequency], showPatronBadge),
      frequency: initialFrequency,
    },
    // otherwise typing "15" after an error would complain about the minimum at "1"
    reValidateMode: "onSubmit",
  });

  const frequency = useWatch({ control, name: "frequency" });
  const amount = useWatch({ control, name: "amount" });
  const amounts = frequency === "yearly" ? donationAmounts.yearly : donationAmounts.monthly;
  const defaultAmount = getDefaultAmount(frequency, amounts, showPatronBadge);

  // flags can arrive after the form has already picked its default amount
  useEffect(() => {
    if (!amountChosen) {
      setValue("amount", defaultAmount);
    }
  }, [amountChosen, defaultAmount, setValue]);

  const getAmountError = (amount: number | null) => {
    if (amount === null) return t("donations_box.amount_required_error");
    if (!Number.isInteger(amount)) return t("donations_box.amount_validation_error");
    if (amount < DONATION_MIN_AMOUNT) {
      return t("donations_box.amount_minimum_error", {
        min_amount_with_currency: localizeUSD(DONATION_MIN_AMOUNT, i18n.language, { symbolOnly: true }),
      });
    }
    return undefined;
  };

  const getSubmitLabel = () => {
    // don't offer to donate an amount that we'd reject
    if (amount === null || getAmountError(amount)) return t("donate");
    const amount_with_currency = localizeUSD(amount, i18n.language);
    switch (frequency) {
      case "monthly":
        return t("donations_box.donate_monthly_button", { amount_with_currency });
      case "yearly":
        return t("donations_box.donate_yearly_button", { amount_with_currency });
      case "one-time":
        return t("donations_box.donate_one_time_button", { amount_with_currency });
    }
  };

  const {
    error,
    isPending,
    mutate: initiateDonation,
  } = useMutation<void, RpcError, { amount: number; frequency: Frequency }>({
    mutationFn: async ({ amount, frequency }) => {
      const source = router.query.utm_source as string;

      const sessionUrl = await service.donations.initiateDonation(amount, FREQUENCIES[frequency], source);

      // Redirect to Stripe Checkout
      window.location.href = sessionUrl;
    },
  });

  const onSubmit = handleSubmit(({ amount, frequency }) => {
    // validation already rejects an empty amount, this is for the type checker
    if (amount === null) return;
    initiateDonation({ amount, frequency });
  });

  const handleDonationAmountClick =
    ({ amount, onChange }: { amount: number; onChange: (...event: unknown[]) => void }) =>
    () => {
      onChange(amount);
      setCustomAmountText("");
      setIsPredefinedAmount(true);
      setAmountChosen(true);
      clearErrors("amount");
    };

  const handleCustomAmountChange = (text: string, onChange: (...event: unknown[]) => void) => {
    onChange(text === "" ? null : Number(text));
    setCustomAmountText(text);
    setIsPredefinedAmount(false);
    setAmountChosen(true);
    clearErrors("amount");
  };

  const handleFrequencyChange = (value: Frequency, onChange: (...event: unknown[]) => void) => {
    onChange(value);
    setCustomAmountText("");
    setIsPredefinedAmount(true);
    setAmountChosen(false);
    clearErrors("amount");
  };

  return (
    <StyledForm onSubmit={onSubmit} noValidate>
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
      <StyledIconText sx={{ marginBottom: 2 }}>
        <InfoIcon fontSize="small" />
        <Typography variant="body2">{t("donations_box.currency_notice")}</Typography>
      </StyledIconText>
      <Controller
        name="amount"
        control={control}
        rules={{ validate: getAmountError }}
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
                    {localizeUSD(value, i18n.language, { symbolOnly: true })}
                  </StyledAmountButton>
                );
              }),
              <div key="input">
                <StyledAmountInputWrapper>
                  <StyledAmountInput
                    {...field}
                    isActive={!isPredefinedAmount}
                    symbolLength={currencySymbol.symbol.length}
                    symbolPosition={currencySymbol.position}
                    accent={errors.amount ? "var(--mui-palette-error-main)" : getAccent(field.value ?? 0)}
                    value={customAmountText}
                    type="number"
                    min={DONATION_MIN_AMOUNT}
                    placeholder={t("donations_box.other_amount_label")}
                    aria-label={t("donations_box.other_amount_label")}
                    aria-invalid={!!errors.amount}
                    aria-describedby={errors.amount ? AMOUNT_ERROR_ID : undefined}
                    // not on focus, so that tabbing through to the submit button keeps the chosen amount
                    onClick={() => {
                      if (isPredefinedAmount) handleCustomAmountChange("", field.onChange);
                    }}
                    onChange={(e) => handleCustomAmountChange(e.target.value, field.onChange)}
                    id="amount"
                  />
                  <StyledCurrencySymbol
                    aria-hidden
                    position={currencySymbol.position}
                    isFilled={customAmountText !== ""}
                  >
                    {currencySymbol.symbol}
                  </StyledCurrencySymbol>
                </StyledAmountInputWrapper>
                {errors.amount && (
                  <StyledIconText id={AMOUNT_ERROR_ID} role="alert" sx={{ marginTop: 1 }}>
                    <ErrorIcon fontSize="small" color="error" />
                    <Typography variant="body2">{errors.amount.message}</Typography>
                  </StyledIconText>
                )}
              </div>,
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
        {getSubmitLabel()}
      </StyledSubmitButton>
    </StyledForm>
  );
}

export default function DonationsBox() {
  const featuresReady = useFeatureFlagsReady();

  // the form picks its defaults when it first renders, so it can't start before the flags are known
  return featuresReady ? <DonationsForm /> : <CenteredSpinner minHeight="20rem" />;
}
