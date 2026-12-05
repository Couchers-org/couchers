import { Clear } from "@mui/icons-material";
import {
  alpha,
  Autocomplete,
  AutocompleteChangeReason,
  AutocompleteInputChangeReason,
  CircularProgress,
  debounce,
  FormHelperText,
  InputAdornment,
  InputProps,
  styled,
} from "@mui/material";
import IconButton from "components/IconButton";
import { MyLocationIcon, SearchIcon } from "components/Icons";
import TextField from "components/TextField";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";
import { forwardRef, SyntheticEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { service } from "service";
import { theme } from "theme";
import { useLocationSearchSession } from "utils/geocodeTelemetry";
import { GeocodeResult, useGeocodeQuery } from "utils/hooks";
import useMyLocation from "utils/useMyLocation";

import { MIN_SEARCH_LENGTH, SEARCH_DEBOUNCE_MS } from "./constants";
import { buildLocationDisplayOptions, isNoResultsOption } from "./displayOptions";
import { geocodeResult2String } from "./geocodeResult2String";
import useLocationAutocompleteOpen from "./useLocationAutocompleteOpen";

interface LocationAutocompleteOutlinedProps {
  className?: string;
  defaultValue?: string;
  disableRegions?: boolean;
  fieldError?: string | undefined;
  fullWidth?: boolean;
  hasSearchValue?: boolean;
  /** Where to render hints and errors. Defaults to under the field. */
  helperTextContainer?: HTMLElement | null;
  id?: string;
  InputProps?: InputProps;
  label?: string;
  name: string;
  onChange: (value: GeocodeResult | undefined) => void;
  onClear?: () => void;
  placeholder?: string;
  required?: string;
  showFullDisplayName?: boolean;
  /** Soft-promote city hits over neighbourhoods, venues, addresses etc. */
  preferCity?: boolean;
  /** Rank places near the user's approximate location higher. Never prompts for permission. */
  biasToUserLocation?: boolean;
  /** Show a "use my location" button that fills the field from the device position. */
  showUseMyLocation?: boolean;
  requirePeliasGid: boolean;
  autocompleteContext: string;
}

const IconWrapper = styled("div")({
  display: "flex",
  alignItems: "center",
  borderRadius: "50%",
  backgroundColor: alpha(theme.palette.primary.light, 0.2),
  padding: theme.spacing(0.75),

  "&:hover": {
    backgroundColor: alpha(theme.palette.primary.light, 0.4),
  },
});

const StyledClearIcon = styled(Clear)(({ theme }) => ({
  color: theme.palette.primary.main,
  fontSize: "30px",
  height: "18px",
  width: "18px",
}));

const LocationAutocompleteOutlined = forwardRef(function LocationAutocomplete(
  props: LocationAutocompleteOutlinedProps,
  ref,
) {
  const {
    className,
    defaultValue = "",
    fieldError,
    fullWidth,
    hasSearchValue,
    helperTextContainer,
    id = "location-autocomplete-outlined",
    InputProps,
    label,
    onChange,
    onClear,
    placeholder,
    showFullDisplayName = false,
    preferCity = false,
    biasToUserLocation = false,
    showUseMyLocation = false,
    requirePeliasGid,
    autocompleteContext,
  } = props;
  const { t } = useTranslation([GLOBAL]);

  const [inputValue, setInputValue] = useState<string>(defaultValue || "");
  const [selected, setSelected] = useState<GeocodeResult | null>(null);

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

  // Nominatim fallback: no as-you-type queries (OSM usage policy), the user submits instead.
  const isSubmitMode = provider === "nominatim";

  const debouncedQuery = useMemo(() => debounce((value: string) => query(value), SEARCH_DEBOUNCE_MS), [query]);
  useEffect(() => () => debouncedQuery.clear(), [debouncedQuery]);

  useEffect(() => {
    if (!hasSearchValue) {
      setInputValue("");
      setSelected(null);
    }
  }, [hasSearchValue]);

  const searchSubmit = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    debouncedQuery.clear();
    query(trimmed);
  };

  const { isOpen, setIsOpen, closeIfAllowed, handleEnterKeyDown } = useLocationAutocompleteOpen({
    id,
    inputValue,
    options,
    query,
    isSubmitMode,
    searchSubmit,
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

  // The clear button replaces "use my location" once the field has content.
  const hasClearableValue = inputValue !== "" || selected !== null;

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
    setSelected(place);
    onChange(place);
  };

  const handleChange = (
    event: SyntheticEvent<Element, Event>,
    newValue: NonNullable<string | GeocodeResult> | null,
    reason: AutocompleteChangeReason,
  ) => {
    if (reason === "blur") {
      closeIfAllowed();
      return;
    }

    if (isNoResultsOption(newValue)) {
      return;
    }

    if (reason === "selectOption") {
      searchSession.onSelect(newValue as GeocodeResult);
      setSelected(newValue as GeocodeResult);
      onChange(newValue as GeocodeResult | undefined);
      setIsOpen(false);
      service.bugs.geolocationClickInfo({
        context: autocompleteContext,
        formattedResultJson: JSON.stringify(options),
        searchChoiceJson: JSON.stringify(newValue),
      });
    }
  };

  const handleInputChange = (
    event: React.SyntheticEvent<Element, Event>,
    newValue: string,
    reason: AutocompleteInputChangeReason,
  ) => {
    if (inputValue !== newValue) {
      setInputValue(newValue);
    }

    resetMyLocationError();

    if (reason === "input") {
      searchSession.onInput(newValue);
    } else if (reason === "clear") {
      searchSession.onClear();
    }

    if (newValue === "") {
      debouncedQuery.clear();
      clearGeocodeResults();
      setIsOpen(false);
      if (onClear) {
        onClear();
      }
      return;
    }

    // Ignore MUI's "reset" and "clear" events.
    if (reason !== "input") {
      return;
    }

    if (isSubmitMode) {
      // Submit mode: drop stale results and close the list.
      debouncedQuery.clear();
      clearGeocodeResults();
      setIsOpen(false);
      return;
    }

    const trimmed = newValue.trim();
    if (trimmed.length >= MIN_SEARCH_LENGTH) {
      setIsOpen(true);
      debouncedQuery(trimmed);
    } else {
      debouncedQuery.clear();
      clearGeocodeResults();
      setIsOpen(false);
    }
  };

  const helperText =
    myLocationError ||
    (isProviderUnavailable
      ? t("location_autocomplete.provider_unavailable")
      : isSubmitMode
        ? t("location_autocomplete.search_location_hint")
        : undefined);
  const hasError = !!fieldError || !!geocodeError || isProviderUnavailable || !!myLocationError;

  return (
    <Autocomplete
      className={className}
      clearIcon={
        <IconWrapper>
          <StyledClearIcon />
        </IconWrapper>
      }
      disableClearable={false}
      // Close the on-screen keyboard after a place is tapped
      blurOnSelect="touch"
      value={selected}
      inputValue={inputValue}
      id={id}
      ref={ref}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          error={hasError}
          helperText={helperTextContainer ? undefined : helperText}
          fullWidth={fullWidth}
          variant="outlined"
          placeholder={placeholder}
          slotProps={{
            ...params.slotProps,
            input: {
              ...params.slotProps.input,
              endAdornment: (
                <>
                  {params.slotProps.input.endAdornment}
                  {helperTextContainer &&
                    helperText &&
                    createPortal(
                      <FormHelperText error={hasError} sx={{ textAlign: "center", mt: 1, mx: 2 }}>
                        {helperText}
                      </FormHelperText>,
                      helperTextContainer,
                    )}
                  <InputAdornment
                    position="end"
                    sx={{
                      marginRight: inputValue === "" ? theme.spacing(1) : 0,
                    }}
                  >
                    {/* Reverse geocode only works on Pelias. */}
                    {showUseMyLocation && provider === "pelias" && !hasClearableValue && (
                      <IconButton
                        aria-label={t("use_my_location.button_a11y")}
                        title={t("use_my_location.button_a11y")}
                        onClick={handleUseMyLocation}
                        disabled={isLocating}
                        size="small"
                        sx={{ marginRight: theme.spacing(1) }}
                      >
                        {isLocating ? <CircularProgress size="1.25rem" /> : <MyLocationIcon />}
                      </IconButton>
                    )}
                    {isSubmitMode && (
                      <IconButton
                        aria-label={t("location_autocomplete.search_location_button")}
                        onClick={() => {
                          searchSubmit();
                          setIsOpen(true);
                        }}
                        size="small"
                        sx={{ marginRight: theme.spacing(1) }}
                      >
                        <SearchIcon />
                      </IconButton>
                    )}
                    {InputProps?.endAdornment}
                  </InputAdornment>
                </>
              ),
            },
          }}
        />
      )}
      loading={isLoading}
      options={displayOptions}
      open={isOpen}
      onClose={closeIfAllowed}
      getOptionLabel={(option) => {
        return geocodeResult2String(option, showFullDisplayName);
      }}
      getOptionDisabled={(option) => isNoResultsOption(option)}
      onChange={handleChange}
      onInputChange={handleInputChange}
      onKeyDown={handleEnterKeyDown}
      freeSolo
      multiple={false}
      filterOptions={(opts) => opts}
      sx={{
        width: 300,
        "& button.MuiButtonBase-root": {
          visibility: "visible",
        },
      }}
    />
  );
});

export default LocationAutocompleteOutlined;
