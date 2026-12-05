import { Clear } from "@mui/icons-material";
import { alpha, Autocomplete, AutocompleteChangeReason, InputAdornment, InputProps, styled } from "@mui/material";
import IconButton from "components/IconButton";
import { SearchIcon } from "components/Icons";
import TextField from "components/TextField";
import { useTranslation } from "i18n";
import { GLOBAL } from "i18n/namespaces";
import { forwardRef, SyntheticEvent, useEffect, useState } from "react";
import { service } from "service";
import { theme } from "theme";
import { GeocodeResult, useGeocodeQuery } from "utils/hooks";

interface LocationAutocompleteOutlinedProps {
  className?: string;
  defaultValue?: string;
  disableRegions?: boolean;
  fieldError?: string | undefined;
  fullWidth?: boolean;
  hasSearchValue?: boolean;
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
    id = "location-autocomplete-outlined",
    InputProps,
    label,
    onChange,
    onClear,
    placeholder,
    showFullDisplayName = false,
    preferCity = false,
    requirePeliasGid,
    autocompleteContext,
  } = props;
  const { t } = useTranslation([GLOBAL]);

  const [isOpen, setIsOpen] = useState(false);
  const [inputValue, setInputValue] = useState<string>(defaultValue || "");
  const [selected, setSelected] = useState<GeocodeResult | null>(null);

  const {
    query,
    results: options,
    error: geocodeError,
    isLoading,
    isProviderUnavailable,
  } = useGeocodeQuery({
    preferCity,
    requirePeliasGid,
  });

  useEffect(() => {
    if (!hasSearchValue) {
      setInputValue("");
      setSelected(null);
    }
  }, [hasSearchValue]);

  const handleChange = (
    event: SyntheticEvent<Element, Event>,
    newValue: NonNullable<string | GeocodeResult> | null,
    reason: AutocompleteChangeReason,
  ) => {
    if (reason === "selectOption") {
      onChange(newValue as GeocodeResult | undefined);
      setIsOpen(false);
      service.bugs.geolocationClickInfo({
        context: autocompleteContext,
        formattedResultJson: JSON.stringify(options),
        searchChoiceJson: JSON.stringify(newValue),
      });
    }
  };

  const handleSearchSubmit = () => {
    query(inputValue);
    setIsOpen(true);
  };

  const handleInputChange = (event: React.SyntheticEvent<Element, Event>, newValue: string) => {
    if (inputValue !== newValue) {
      setInputValue(newValue);
    }

    if (newValue === "" && onClear) {
      onClear();
    }
  };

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
          error={!!fieldError || !!geocodeError || isProviderUnavailable}
          helperText={isProviderUnavailable ? t("location_autocomplete.provider_unavailable") : undefined}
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
                  <InputAdornment
                    position="end"
                    sx={{
                      marginRight: inputValue === "" ? theme.spacing(1) : 0,
                    }}
                  >
                    <IconButton
                      aria-label={t("location_autocomplete.search_location_button")}
                      onClick={handleSearchSubmit}
                      size="small"
                      sx={{ marginRight: theme.spacing(1) }}
                    >
                      <SearchIcon />
                    </IconButton>
                    {InputProps?.endAdornment}
                  </InputAdornment>
                </>
              ),
            },
          }}
        />
      )}
      loading={isLoading}
      options={options || []}
      open={isOpen}
      onClose={() => setIsOpen(false)}
      getOptionLabel={(option) => {
        return geocodeResult2String(option, showFullDisplayName);
      }}
      onChange={handleChange}
      onInputChange={handleInputChange}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          handleSearchSubmit();
        }
      }}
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

function geocodeResult2String(option: GeocodeResult | string, full: boolean) {
  if (typeof option === "string") {
    return option;
  }
  if (full) {
    return option.name;
  }
  return option.simplifiedName;
}

export default LocationAutocompleteOutlined;
