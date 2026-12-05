import { Clear } from "@mui/icons-material";
import {
  alpha,
  Autocomplete,
  AutocompleteChangeReason,
  AutocompleteInputChangeReason,
  debounce,
  FormHelperText,
  InputAdornment,
  InputProps,
  styled,
} from "@mui/material";
import IconButton from "components/IconButton";
import { SearchIcon } from "components/Icons";
import TextField from "components/TextField";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";
import { forwardRef, SyntheticEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { service } from "service";
import { theme } from "theme";
import { GeocodeResult, useGeocodeQuery } from "utils/hooks";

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
  /**
   * Where to render hints and errors, so they take their own space instead of
   * growing a fixed-height host. Rendered under the field when not provided.
   */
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
  /**
   * Soft-promote city hits over a leading neighbourhood, macrocounty, venue, address etc.
   */
  preferCity?: boolean;
  /**
   * Rank places near the user's approximate location higher. Silent
   * best-effort: no permission prompt, unbiased results when unavailable
   */
  biasToUserLocation?: boolean;
  /**
   * Whether the chosen location is persisted by its Pelias gid. Required, and must
   * be `true` wherever that happens; the geocoding layer decides what that rules
   * out (see utils/geocode.ts).
   */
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
  } = useGeocodeQuery({ preferCity, biasToUserLocation, requirePeliasGid });
  // Geocode.earth is unavailable (or our plan's limits are reached) and we are
  // serving results from the Nominatim fallback, which must not be queried
  // as-you-type (OSM usage policy). The user types, then submits with Enter or
  // the search button.
  const isSubmitMode = provider === "nominatim";

  const debouncedQuery = useMemo(() => debounce((value: string) => query(value), SEARCH_DEBOUNCE_MS), [query]);
  useEffect(() => () => debouncedQuery.clear(), [debouncedQuery]);

  useEffect(() => {
    if (!hasSearchValue) {
      setInputValue("");
      setSelected(null);
    }
  }, [hasSearchValue]);

  // Run the geocode request only — the open hook opens the list after calling this.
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

  // When an outage flips us into submit mode, drop any pending typeahead and
  // close the list so a leftover debounce cannot query Nominatim from a keystroke.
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

    if (newValue === "") {
      debouncedQuery.clear();
      clearGeocodeResults();
      setIsOpen(false);
      if (onClear) {
        onClear();
      }
      return;
    }

    // MUI fires "reset" (selection made) and "clear" separately from typing;
    // only a real keystroke should trigger a new search.
    if (reason !== "input") {
      return;
    }

    if (isSubmitMode) {
      // No request until the user submits. Any results still on screen belong
      // to the previously submitted text, so drop them and close the list.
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

  const helperText = isProviderUnavailable
    ? t("location_autocomplete.provider_unavailable")
    : isSubmitMode
      ? t("location_autocomplete.search_location_hint")
      : undefined;
  const hasError = !!fieldError || !!geocodeError || isProviderUnavailable;

  return (
    <Autocomplete
      className={className}
      clearIcon={
        <IconWrapper>
          <StyledClearIcon />
        </IconWrapper>
      }
      disableClearable={false}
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
