import {
  AutocompleteChangeReason,
  AutocompleteInputChangeReason,
  CircularProgress,
  debounce,
  SxProps,
  Theme,
} from "@mui/material";
import Autocomplete from "components/Autocomplete";
import IconButton from "components/IconButton";
import { MyLocationIcon, SearchIcon } from "components/Icons";
import { GLOBAL } from "i18n/namespaces";
import { useTranslation } from "next-i18next";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Control, useController, useFormState } from "react-hook-form";
import { service } from "service";
import { useLocationSearchSession } from "utils/geocodeTelemetry";
import { GeocodeResult, useGeocodeQuery } from "utils/hooks";
import useMyLocation from "utils/useMyLocation";

import { MIN_SEARCH_LENGTH, SEARCH_DEBOUNCE_MS } from "./constants";
import { buildLocationDisplayOptions, isNoResultsOption } from "./displayOptions";
import { geocodeResult2String } from "./geocodeResult2String";
import useLocationAutocompleteOpen from "./useLocationAutocompleteOpen";

interface LocationAutocompleteProps {
  className?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  control: Control<any>;
  defaultValue: GeocodeResult | "";
  fieldError: string | undefined;
  fullWidth?: boolean;
  label?: string;
  placeholder?: string;
  id?: string;
  variant?: "filled" | "standard" | "outlined" | undefined;
  name: string;
  onChange?(value: GeocodeResult | ""): void;
  required?: string;
  showFullDisplayName?: boolean;
  disableRegions?: boolean;
  /** Soft-promote city hits over a leading neighbourhood, macrocounty, venue, address etc */
  preferCity?: boolean;
  /** Rank places near the user's approximate location higher. Never prompts for permission. */
  biasToUserLocation?: boolean;
  /** Show a "use my location" button that fills the field from the device position. */
  showUseMyLocation?: boolean;
  requirePeliasGid: boolean;
  autocompleteContext: string;
  /** Lock the field with a spinner while the parent navigates or submits. */
  isPending?: boolean;
  sx?: SxProps<Theme>;
}

function isSameLocation(option: GeocodeResult | string, value: GeocodeResult | string): boolean {
  if (typeof option === "string" || typeof value === "string") {
    return option === value;
  }
  if (option?.peliasGid && value?.peliasGid) {
    return option.peliasGid === value.peliasGid;
  }
  return option?.simplifiedName === value?.simplifiedName;
}

const LocationAutocomplete = React.forwardRef(function LocationAutocomplete(props: LocationAutocompleteProps, ref) {
  const {
    className,
    control,
    defaultValue,
    fieldError,
    fullWidth,
    label,
    placeholder,
    id = "location-autocomplete",
    name,
    variant = "standard",
    onChange,
    required,
    showFullDisplayName = false,
    disableRegions = false,
    preferCity = false,
    biasToUserLocation = false,
    showUseMyLocation = false,
    requirePeliasGid,
    autocompleteContext,
    isPending = false,
    sx,
  } = props;

  const { t } = useTranslation(GLOBAL);

  const controller = useController({
    name,
    defaultValue: defaultValue ?? "",
    control,
    rules: {
      required,
      validate: {
        // Free text is not a place; return bare false so no message shows while the list is open.
        didSelect: (value) => value === "" || typeof value !== "string",
        isSpecific: (value) => (!value?.isRegion || !disableRegions ? true : t("location_autocomplete.more_specific")),
      },
    },
  });

  const {
    query,
    clear: clearGeocodeResults,
    results: options,
    error: geocodeError,
    isLoading,
    provider,
    isProviderUnavailable,
  } = useGeocodeQuery({ preferCity, biasToUserLocation, requirePeliasGid, surface: autocompleteContext });
  const searchSession = useLocationSearchSession({
    surface: autocompleteContext,
    provider,
    results: options,
    error: geocodeError,
    isProviderUnavailable,
  });
  // Destination searches (preferCity) want the city, other fields the precise place.
  const {
    getMyLocation,
    isLoading: isLocating,
    error: myLocationError,
    reset: resetMyLocationError,
  } = useMyLocation({ collapseToCity: preferCity });

  const { submitCount } = useFormState({ control });

  // Nominatim fallback: no as-you-type queries (OSM usage policy), the user submits instead.
  const isSubmitMode = provider === "nominatim";

  const debouncedQuery = useMemo(() => debounce((value: string) => query(value), SEARCH_DEBOUNCE_MS), [query]);
  useEffect(() => () => debouncedQuery.clear(), [debouncedQuery]);

  const [inputValue, setInputValue] = useState<string>("");

  const searchSubmit = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    query(trimmed);
  };

  const freeTextForSubmit = typeof controller.field.value === "string" ? controller.field.value : "";

  const { isOpen, setIsOpen, closeIfAllowed, handleEnterKeyDown } = useLocationAutocompleteOpen({
    id,
    inputValue,
    options,
    query,
    isSubmitMode,
    searchSubmit,
    enableSubmitReopen: true,
    freeTextForSubmit,
    submitCount,
    onSubmitReopen: searchSession.onSubmitReopen,
  });

  // Cancel pending typeahead when switching to submit mode.
  const wasSubmitModeRef = useRef(isSubmitMode);
  useEffect(() => {
    if (isSubmitMode && !wasSubmitModeRef.current) {
      debouncedQuery.clear();
      setIsOpen(false);
    }
    wasSubmitModeRef.current = isSubmitMode;
  }, [debouncedQuery, isSubmitMode, setIsOpen]);

  const displayOptions = buildLocationDisplayOptions(
    options,
    inputValue,
    isLoading,
    t("location_autocomplete.no_results"),
  );

  // Select the device's place as if picked from the list. On failure the hook shows a message.
  const handleUseMyLocation = async () => {
    const place = await getMyLocation();
    if (!place) {
      return;
    }
    searchSession.onUseMyLocation();
    debouncedQuery.clear();
    clearGeocodeResults();
    setIsOpen(false);
    setInputValue(geocodeResult2String(place, showFullDisplayName));
    controller.field.onChange(place);
    onChange?.(place);
  };

  const handleInputChange = (value: string, reason: AutocompleteInputChangeReason) => {
    // Ignore MUI's "reset" event fired when an option is selected.
    if (value === controller.field.value?.simplifiedName) return;

    setInputValue(value);
    resetMyLocationError();
    // Keep the raw string as the form value until an option is picked, so validation (didSelect) fails.
    controller.field.onChange(value ?? "");

    if (reason === "input") {
      searchSession.onInput(value);
    } else if (reason === "clear") {
      searchSession.onClear();
    }

    if (reason === "input" || reason === "clear") {
      const trimmed = value.trim();
      if (isSubmitMode) {
        // Submit mode: drop stale results and close the list, so Enter means "search this text".
        clearGeocodeResults();
        setIsOpen(false);
        return;
      }
      if (trimmed.length >= MIN_SEARCH_LENGTH) {
        setIsOpen(true);
        debouncedQuery(trimmed);
      } else {
        debouncedQuery.clear();
        clearGeocodeResults();
        setIsOpen(false);
      }
    }
  };

  const handleChange = (value: GeocodeResult | string | null, reason: AutocompleteChangeReason) => {
    if (reason === "blur") {
      closeIfAllowed();
      return;
    }

    // Ignore the "No results" placeholder.
    if (isNoResultsOption(value)) {
      return;
    }

    controller.field.onChange(value ?? "");

    if (typeof value === "string") {
      setInputValue(value);
      // Defensive: treat freeSolo "createOption" as an explicit search.
      if (reason === "createOption") {
        debouncedQuery.clear();
        query(value);
        setIsOpen(true);
      }
    } else {
      if (value) {
        searchSession.onSelect(value);
        setInputValue(geocodeResult2String(value, showFullDisplayName));
        service.bugs.geolocationClickInfo({
          context: autocompleteContext,
          formattedResultJson: JSON.stringify(options),
          searchChoiceJson: JSON.stringify(value),
        });
      } else {
        setInputValue("");
      }
      onChange?.(value ?? "");
      setIsOpen(false);
    }
  };

  // The clear button replaces "use my location" once the field has content.
  const hasClearableValue =
    inputValue !== "" || (typeof controller.field.value === "object" && controller.field.value !== null);

  return (
    <Autocomplete
      data-testid="location-autocomplete"
      className={className}
      id={id}
      ref={ref}
      inputRef={controller.field.ref}
      label={label}
      error={
        fieldError ||
        (isProviderUnavailable ? t("location_autocomplete.provider_unavailable") : geocodeError) ||
        myLocationError
      }
      fullWidth={fullWidth}
      variant={variant}
      placeholder={placeholder}
      sx={sx}
      helperText={isSubmitMode ? t("location_autocomplete.search_location_hint") : undefined}
      endAdornment={
        <>
          {isPending && <CircularProgress size="1.25rem" />}
          {/* Reverse geocode only works on Pelias. */}
          {showUseMyLocation && provider === "pelias" && !hasClearableValue && !isPending && (
            <IconButton
              aria-label={t("use_my_location.button_a11y")}
              title={t("use_my_location.button_a11y")}
              onClick={handleUseMyLocation}
              disabled={isLocating}
              size="small"
            >
              {isLocating ? <CircularProgress size="1.25rem" /> : <MyLocationIcon />}
            </IconButton>
          )}
          {isSubmitMode && !isPending && (
            <IconButton
              aria-label={t("location_autocomplete.search_location_button")}
              onClick={() => {
                searchSubmit();
                setIsOpen(true);
              }}
              size="small"
            >
              <SearchIcon />
            </IconButton>
          )}
        </>
      }
      loading={isLoading}
      loadingText={t("location_autocomplete.loading")}
      options={displayOptions}
      open={isOpen && !isPending}
      onClose={closeIfAllowed}
      readOnly={isPending}
      value={controller.field.value}
      getOptionLabel={(option: GeocodeResult | string) => {
        return geocodeResult2String(option, showFullDisplayName);
      }}
      getOptionDisabled={(option) => isNoResultsOption(option)}
      isOptionEqualToValue={isSameLocation}
      filterOptions={(opts) => opts}
      onInputChange={(_e, value, reason) => handleInputChange(value, reason)}
      onChange={(_e, value, reason) => handleChange(value, reason)}
      onKeyDown={handleEnterKeyDown}
      disableClearable={!hasClearableValue || isPending}
      // Always show the clear control when rendered, including on touch.
      slotProps={{
        clearIndicator: {
          sx: { visibility: "visible" },
        },
      }}
      onBlur={controller.field.onBlur}
      freeSolo
      multiple={false}
    />
  );
});

export default LocationAutocomplete;
