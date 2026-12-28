import { InfoOutlined } from "@mui/icons-material";
import {
  Box,
  Button,
  DialogActions,
  MenuItem,
  Select,
  SelectChangeEvent,
  Slider,
  SliderThumb,
  SwipeableDrawer,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import { styled, useMediaQuery } from "@mui/system";
import CustomColorSwitch from "components/CustomColorSwitch";
import { Dialog, DialogTitle } from "components/Dialog";
import Divider from "components/Divider";
import IconButton from "components/IconButton";
import { CloseIcon } from "components/Icons";
import PlusMinusSelector from "components/PlusMinusSelector";
import TextField from "components/TextField";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { useTranslation } from "i18n";
import { GLOBAL, SEARCH } from "i18n/namespaces";
import { HostingStatus, MeetupStatus, SleepingArrangement } from "proto/api_pb";
import { theme } from "theme";

import { verificationRoute } from "../../routes";
import { FilterOptions } from "./SearchPage";
import { useMapSearchActions } from "./state/useMapSearchActions";
import { DEFAULT_AGE_MAX, DEFAULT_AGE_MIN, lastActiveOptions, SleepingArrangementOptions } from "./utils/constants";

interface FilterDialogProps {
  filters: FilterOptions;
  isOpen: boolean;
  onCloseDialog: () => void;
  resetFilters: () => void;
  updateFilter: (filter: FilterOptions) => void;
}

const StyledDialog = styled(Dialog)({
  "& .MuiDialog-paper": {
    borderRadius: "20px",
    width: "100%",
    padding: theme.spacing(1),
    [theme.breakpoints.up("md")]: {
      maxWidth: "50%",
    },
  },
});

const StyledSheet = styled(SwipeableDrawer)(({ theme }) => ({
  "& .MuiDrawer-paper": {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: "90vh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    padding: theme.spacing(0, 2),
  },
}));

const Puller = styled("div")({
  width: 30,
  height: 6,
  backgroundColor: "var(--mui-palette-grey-300)",
  borderRadius: 3,
  margin: "8px auto",
  flexShrink: 0,
});

const SheetTitle = styled("h2")({
  ...theme.typography.h2,
  margin: theme.spacing(0.5, 0, 1),
  flexShrink: 0,
});

const SheetScrollContent = styled("div")(({ theme }) => ({
  overflowY: "auto",
  flexGrow: 1,
  // lets it shrink to the sheet's height so it scrolls; a flex item otherwise stays as tall as its content
  minHeight: 0,
  WebkitOverflowScrolling: "touch",
  paddingTop: theme.spacing(1),
}));

// Stops sideways scrolling. Not overflow-x: hidden on the scroll area, as then the drawer
// takes every vertical drag as a swipe to close and the filters can't be scrolled on touch
const SheetScrollInner = styled("div")({
  overflowX: "clip",
});

const SheetActionBar = styled("div")(({ theme }) => ({
  display: "flex",
  gap: theme.spacing(1.5),
  padding: theme.spacing(1.5, 0),
  // clear of the phone's home bar and, while it's showing, the cookie banner
  paddingBottom: `calc(${theme.spacing(2)} + env(safe-area-inset-bottom, 0px) + var(--cookie-banner-height, 0px))`,
  borderTop: "1px solid var(--mui-palette-divider)",
  flexShrink: 0,
}));

const FilterItemsContainer = styled("div")({
  display: "flex",
  flexDirection: "column",
  padding: theme.spacing(1, 2),
  overflowY: "auto",
  maxHeight: "60vh",
});

const FilterItemRow = styled("div")(({ theme }) => ({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  width: "100%",
  marginBottom: theme.spacing(2),
  [theme.breakpoints.down("md")]: {
    flexWrap: "wrap",
    rowGap: theme.spacing(0.5),
    "& .MuiTypography-body1": {
      fontSize: "0.875rem",
    },
    "& .MuiToggleButton-root": {
      fontSize: "0.75rem",
    },
    // right-aligned like the switches, also when it wraps under its label
    "& .MuiToggleButtonGroup-root": {
      marginLeft: "auto",
      // the desktop overhang would be clipped by the sheet's scroll area
      marginRight: 0,
      // long labels wrap rather than pushing the group past the screen edge
      maxWidth: "100%",
    },
    "& .MuiSelect-select, & .MuiMenuItem-root": {
      fontSize: "0.875rem",
    },
    "& .MuiIconButton-root": {
      width: 24,
      height: 24,
      "& svg": { fontSize: "1rem" },
    },
  },
}));

const StyledSlider = styled(Slider)(({ theme }) => ({
  height: 3,
  padding: "13px 0",
  // room for half a thumb at each end, inside the row rather than past it
  margin: theme.spacing(0, 2),
  width: `calc(100% - ${theme.spacing(4)})`,

  "& .MuiSlider-thumb": {
    height: 27,
    width: 27,
    backgroundColor: "#fff",
    border: "1px solid currentColor",
    "&:hover": {
      boxShadow: "0 0 0 8px rgba(58, 133, 137, 0.16)",
    },
    "& .thumb-bar": {
      height: 9,
      width: 1,
      backgroundColor: "currentColor",
      marginLeft: 1,
      marginRight: 1,
    },
  },
  "& .MuiSlider-track": {
    height: 3,
  },
  "& .MuiSlider-rail": {
    color: "var(--mui-palette-grey-200)",
    opacity: 1,
    height: 3,
  },
}));

interface SliderThumbComponentProps extends React.HTMLAttributes<unknown> {
  children?: React.ReactNode;
}

function SliderThumbComponent(props: SliderThumbComponentProps) {
  const { children, ...other } = props;
  return (
    <SliderThumb {...other}>
      {children}
      <span className="thumb-bar" />
      <span className="thumb-bar" />
      <span className="thumb-bar" />
    </SliderThumb>
  );
}

const FilterDialog = ({ filters, isOpen, onCloseDialog, resetFilters, updateFilter }: FilterDialogProps) => {
  const { t } = useTranslation([GLOBAL, SEARCH]);
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const { data: currentUser } = useCurrentUser();

  const { setSearchFilters } = useMapSearchActions();

  const handleKeywordChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    updateFilter({ query: event.target.value });
  };

  // Enter only puts the keyboard away; the keyword is searched once Apply is pressed
  const handleKeywordKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" && event.target instanceof HTMLElement) {
      event.target.blur();
    }
  };

  const handleAcceptsPetsChange = () => {
    updateFilter({ acceptsPets: !filters.acceptsPets });
  };

  const handleAcceptsKidsChange = () => {
    updateFilter({ acceptsKids: !filters.acceptsKids });
  };

  const handleAcceptsLastMinRequestsChange = () => {
    updateFilter({ acceptsLastMinRequests: !filters.acceptsLastMinRequests });
  };

  const handleAgeRangeChange = (event: Event, newValue: number | number[]) => {
    if (Array.isArray(newValue)) {
      updateFilter({ ageMin: newValue[0], ageMax: newValue[1] });
    }
  };

  const handleDrinkingAllowedChange = (
    event: React.MouseEvent<HTMLElement>,
    newDrinkingAllowed: boolean | undefined,
  ) => {
    updateFilter({ drinkingAllowed: newDrinkingAllowed });
  };

  const handleShowEmptyProfileChange = () => {
    updateFilter({ showEmptyProfile: !filters.showEmptyProfile });
  };

  const handleLastActiveSelect = (event: SelectChangeEvent<number>) => {
    const value = event.target.value as lastActiveOptions;
    updateFilter({ lastActive: value });
  };

  const handleHasReferencesChange = () => {
    updateFilter({ hasReferences: !filters.hasReferences });
  };

  const handleHasStrongVerificationChange = () => {
    updateFilter({ hasStrongVerification: !filters.hasStrongVerification });
  };

  const handleHostingStatusChange = (event: React.MouseEvent<HTMLElement>, newHostingStatus: HostingStatus[]) => {
    updateFilter({ hostingStatus: newHostingStatus });
  };

  const handleMeetupStatusChange = (
    event: React.MouseEvent<HTMLElement>,
    newMeetupStatus: Exclude<
      MeetupStatus,
      MeetupStatus.MEETUP_STATUS_UNKNOWN | MeetupStatus.MEETUP_STATUS_UNSPECIFIED
    >[],
  ) => {
    updateFilter({ meetupStatus: newMeetupStatus });
  };

  const handleNumberOfGuestsChange = (value: number | undefined) => {
    updateFilter({ numGuests: value });
  };

  const handleSleepingArrangementChange = (
    event: React.MouseEvent<HTMLElement>,
    newSleepingArrangement: SleepingArrangementOptions[],
  ) => {
    updateFilter({ sleepingArrangement: newSleepingArrangement });
  };

  const handleSmokesAtHomeChange = (event: React.MouseEvent<HTMLElement>, newSmokesAtHome: boolean | undefined) => {
    updateFilter({ smokesAtHome: newSmokesAtHome });
  };

  const handleSameGenderOnlyChange = () => {
    if (currentUser?.hasStrongVerification) {
      updateFilter({ sameGenderOnly: !filters.sameGenderOnly });
    }
  };

  const handleClearFilters = () => {
    resetFilters();
  };

  const handleApplyFilters = () => {
    setSearchFilters(filters);

    onCloseDialog();
  };

  const titleId = "filter-dialog-title";

  const filterItems = (
    <>
      <FilterItemRow>
        <Typography>{t("search:form.empty_profile_filters.title")}</Typography>
        <CustomColorSwitch
          checked={filters.showEmptyProfile || false}
          onClick={handleShowEmptyProfileChange}
          customColor="var(--mui-palette-primary-main)"
        />
      </FilterItemRow>
      <FilterItemRow>
        <Typography>{t("search:form.host_filters.hosting_status_field_label")}</Typography>
        <ToggleButtonGroup
          onChange={handleHostingStatusChange}
          value={filters.hostingStatus}
          aria-label={t("search:form.host_filters.hosting_status_field_label")}
          size="small"
          color="primary"
          sx={{
            borderRadius: 20,
            marginRight: "-5px",
          }}
        >
          <ToggleButton
            value={HostingStatus.HOSTING_STATUS_CAN_HOST}
            aria-label={t("global:hosting_status.can_host")}
            sx={{ borderRadius: "20px 0 0 20px" }}
          >
            {t("global:hosting_status.can_host")}
          </ToggleButton>
          <ToggleButton value={HostingStatus.HOSTING_STATUS_MAYBE} aria-label={t("global:hosting_status.maybe")}>
            {t("global:hosting_status.maybe")}
          </ToggleButton>
          <ToggleButton
            value={HostingStatus.HOSTING_STATUS_CANT_HOST}
            aria-label={t("global:hosting_status.cant_host")}
            sx={{ borderRadius: "0 20px 20px 0" }}
          >
            {t("global:hosting_status.cant_host")}
          </ToggleButton>
        </ToggleButtonGroup>
      </FilterItemRow>
      <FilterItemRow>
        <Typography>{t("search:form.host_filters.meetup_status_field_label")}</Typography>
        <ToggleButtonGroup
          onChange={handleMeetupStatusChange}
          value={filters.meetupStatus}
          aria-label={t("search:form.host_filters.meetup_status_field_label")}
          size="small"
          color="primary"
          sx={{
            borderRadius: 20,
            marginRight: "-5px",
          }}
        >
          <ToggleButton
            value={MeetupStatus.MEETUP_STATUS_WANTS_TO_MEETUP}
            aria-label={t("global:meetup_status.wants_to_meetup")}
            sx={{ borderRadius: "20px 0 0 20px" }}
          >
            {t("global:meetup_status.wants_to_meetup")}
          </ToggleButton>
          <ToggleButton
            value={MeetupStatus.MEETUP_STATUS_OPEN_TO_MEETUP}
            aria-label={t("global:meetup_status.open_to_meetup")}
          >
            {t("global:meetup_status.open_to_meetup")}
          </ToggleButton>
          <ToggleButton
            value={MeetupStatus.MEETUP_STATUS_DOES_NOT_WANT_TO_MEETUP}
            aria-label={t("global:meetup_status.does_not_want_to_meetup")}
            sx={{ borderRadius: "0 20px 20px 0" }}
          >
            {t("global:meetup_status.does_not_want_to_meetup")}
          </ToggleButton>
        </ToggleButtonGroup>
      </FilterItemRow>
      <FilterItemRow>
        <Typography>{t("search:form.host_filters.last_active_field_label")}</Typography>
        <Select<number>
          id="last_active_filter"
          onChange={handleLastActiveSelect}
          variant="outlined"
          size="small"
          value={filters.lastActive ?? lastActiveOptions.LAST_ACTIVE_ANY}
          sx={isMobile ? { "& .MuiSelect-select": { fontSize: "0.875rem" } } : undefined}
          MenuProps={isMobile ? { sx: { "& .MuiMenuItem-root": { fontSize: "0.875rem" } } } : undefined}
        >
          <MenuItem value={lastActiveOptions.LAST_ACTIVE_ANY}>{t("search:any")}</MenuItem>
          <MenuItem value={lastActiveOptions.LAST_ACTIVE_LAST_YEAR}>
            {t("search:last_active_options.last_year")}
          </MenuItem>
          <MenuItem value={lastActiveOptions.LAST_ACTIVE_LAST_SIX_MONTHS}>
            {t("search:last_active_options.last_6_months")}
          </MenuItem>
          <MenuItem value={lastActiveOptions.LAST_ACTIVE_LAST_3_MONTHS}>
            {t("search:last_active_options.last_3_months")}
          </MenuItem>
          <MenuItem value={lastActiveOptions.LAST_ACTIVE_LAST_MONTH}>
            {t("search:last_active_options.last_month")}
          </MenuItem>
          <MenuItem value={lastActiveOptions.LAST_ACTIVE_LAST_WEEK}>
            {t("search:last_active_options.last_week")}
          </MenuItem>
        </Select>
      </FilterItemRow>
      <FilterItemRow>
        <Typography>{t("search:form.general_filters.has_references")}</Typography>
        <CustomColorSwitch
          checked={filters.hasReferences || false}
          onClick={handleHasReferencesChange}
          customColor={theme.palette.primary.main}
        />
      </FilterItemRow>
      <FilterItemRow>
        <Typography>
          {t("search:form.general_filters.has_strong_verification")}
          {!isMobile && (
            <Tooltip title={t("global:strong_verification.helper_text")}>
              <InfoOutlined
                sx={{
                  fontSize: "16px",
                  color: "var(--mui-palette-primary-main)",
                  marginLeft: theme.spacing(0.5),

                  "$:hover": {
                    cursor: "pointer",
                  },
                }}
              />
            </Tooltip>
          )}
        </Typography>
        <CustomColorSwitch
          checked={filters.hasStrongVerification || false}
          onClick={handleHasStrongVerificationChange}
          customColor="var(--mui-palette-primary-main)"
        />
      </FilterItemRow>
      <FilterItemRow>
        <Box sx={{ display: "flex", flexDirection: "column", flex: 1 }}>
          <Typography
            sx={{
              color: !currentUser?.hasStrongVerification ? "var(--mui-palette-grey-400)" : "inherit",
            }}
          >
            {t("search:form.general_filters.same_gender_only")}
          </Typography>
          {!currentUser?.hasStrongVerification && (
            <Typography
              variant="body2"
              sx={{
                color: "var(--mui-palette-grey-600)",
                marginTop: theme.spacing(0.5),
              }}
            >
              {t("search:form.general_filters.same_gender_only_helper_text")}{" "}
              <a
                href={verificationRoute}
                style={{ color: "var(--mui-palette-primary-main)" }}
                target="_blank"
                rel="noopener noreferrer"
              >
                {t("search:form.general_filters.get_strong_verification")}
              </a>
            </Typography>
          )}
        </Box>
        <CustomColorSwitch
          checked={filters.sameGenderOnly || false}
          onClick={handleSameGenderOnlyChange}
          customColor="var(--mui-palette-primary-main)"
          disabled={!currentUser?.hasStrongVerification}
        />
      </FilterItemRow>
      <FilterItemRow>
        <Typography>{t("search:form.general_filters.accepts_last_minute_requests")}</Typography>
        <CustomColorSwitch
          checked={filters.acceptsLastMinRequests || false}
          onClick={handleAcceptsLastMinRequestsChange}
          customColor="var(--mui-palette-primary-main)"
        />
      </FilterItemRow>
      {/* labelled like the other filters, so it doesn't read as a second search box */}
      <FilterItemRow sx={{ flexDirection: "column", alignItems: "stretch", gap: 1 }}>
        <Typography component="label" htmlFor="keyword-filter">
          {t("search:form.keywords.field_label")}
        </Typography>
        <TextField
          id="keyword-filter"
          name="keyword"
          value={filters.query ?? ""}
          onChange={handleKeywordChange}
          onKeyDown={handleKeywordKeyDown}
          size="small"
          fullWidth
          slotProps={{ htmlInput: { enterKeyHint: "done" } }}
        />
      </FilterItemRow>
      <Divider />
      <Typography variant="h3" sx={{ marginBottom: theme.spacing(2) }}>
        {t("search:form.rules.title")}
      </Typography>
      <FilterItemRow>
        <Typography> {t("search:form.rules.kids_allowed")}</Typography>
        <CustomColorSwitch
          checked={filters.acceptsKids || false}
          onClick={handleAcceptsKidsChange}
          customColor="var(--mui-palette-primary-main)"
        />
      </FilterItemRow>
      <FilterItemRow>
        <Typography> {t("search:form.rules.pets_allowed")}</Typography>
        <CustomColorSwitch
          checked={filters.acceptsPets || false}
          onClick={handleAcceptsPetsChange}
          customColor={theme.palette.primary.main}
        />
      </FilterItemRow>
      <FilterItemRow>
        <Typography> {t("search:form.rules.smokes_at_home")}</Typography>
        <ToggleButtonGroup
          onChange={handleSmokesAtHomeChange}
          value={filters.smokesAtHome}
          aria-label={t("search:form.rules.smokes_at_home")}
          exclusive
          size="small"
          color="primary"
          sx={{
            borderRadius: 20,
            marginRight: "-5px",
          }}
        >
          <ToggleButton value={true} aria-label={t("global:yes")} sx={{ borderRadius: "20px 0 0 20px" }}>
            {t("global:yes")}
          </ToggleButton>
          <ToggleButton value={false} aria-label={t("global:no")} sx={{ borderRadius: "0 20px 20px 0" }}>
            {t("global:no")}
          </ToggleButton>
        </ToggleButtonGroup>
      </FilterItemRow>
      <FilterItemRow>
        <Typography> {t("search:form.rules.alcohol_allowed")}</Typography>
        <ToggleButtonGroup
          onChange={handleDrinkingAllowedChange}
          value={filters.drinkingAllowed}
          aria-label={t("search:form.rules.smokes_at_home")}
          exclusive
          size="small"
          color="primary"
          sx={{
            borderRadius: 20,
            marginRight: "-5px",
          }}
        >
          <ToggleButton value={true} aria-label={t("global:yes")} sx={{ borderRadius: "20px 0 0 20px" }}>
            {t("global:yes")}
          </ToggleButton>
          <ToggleButton value={false} aria-label={t("global:no")} sx={{ borderRadius: "0 20px 20px 0" }}>
            {t("global:no")}
          </ToggleButton>
        </ToggleButtonGroup>
      </FilterItemRow>
      <Divider />
      <Typography variant="h3" sx={{ marginBottom: theme.spacing(2) }}>
        {t("search:form.accommodation_filters.title")}
      </Typography>
      <FilterItemRow>
        <Typography>{t("search:form.accommodation_filters.guests_field_label")}</Typography>
        <Box sx={isMobile ? { "& .MuiTypography-root": { fontSize: "0.875rem" } } : undefined}>
          <PlusMinusSelector onChange={handleNumberOfGuestsChange} value={filters.numGuests} />
        </Box>
      </FilterItemRow>
      <FilterItemRow>
        <Typography>{t("search:form.accommodation_filters.sleeping_arrangement_label")}</Typography>
        <ToggleButtonGroup
          onChange={handleSleepingArrangementChange}
          value={filters.sleepingArrangement}
          aria-label={t("search:form.accommodation_filters.sleeping_arrangement_label")}
          size="small"
          color="primary"
          sx={{
            borderRadius: 20,
            marginRight: "-5px",
          }}
        >
          <ToggleButton
            value={SleepingArrangement.SLEEPING_ARRANGEMENT_COMMON}
            aria-label={t("search:form.accommodation_filters.sleeping_arrangement_filters.common.label")}
            sx={{ borderRadius: "20px 0 0 20px" }}
          >
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.common.label")}
          </ToggleButton>
          <ToggleButton
            value={SleepingArrangement.SLEEPING_ARRANGEMENT_PRIVATE}
            aria-label={t("search:form.accommodation_filters.sleeping_arrangement_filters.private.label")}
          >
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.private.label")}
          </ToggleButton>
          <ToggleButton
            value={SleepingArrangement.SLEEPING_ARRANGEMENT_SHARED_ROOM}
            aria-label={t("search:form.accommodation_filters.sleeping_arrangement_filters.shared_room.label")}
            sx={{ borderRadius: "0 20px 20px 0" }}
          >
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.shared_room.label")}
          </ToggleButton>
        </ToggleButtonGroup>
      </FilterItemRow>
      <FilterItemRow>
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 0.5,
            width: "100%",
            alignItems: {
              xs: "flex-end",
              sm: "flex-end",
            },
            textAlign: {
              xs: "right",
              sm: "right",
            },
          }}
        >
          <Typography variant="caption">
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.common.label")}{" "}
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.common.description")}
          </Typography>
          <Typography variant="caption">
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.private.label")}{" "}
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.private.description")}
          </Typography>
          <Typography variant="caption">
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.shared_room.label")}{" "}
            {t("search:form.accommodation_filters.sleeping_arrangement_filters.shared_room.description")}
          </Typography>
        </Box>
      </FilterItemRow>
      <FilterItemRow>
        <Typography>{t("search:form.host_filters.age.field_label")}</Typography>
      </FilterItemRow>
      <FilterItemRow>
        <StyledSlider
          getAriaLabel={(index) =>
            index === 0 ? t("search:form.host_filters.age.min_age") : t("search:form.host_filters.age.max_age")
          }
          value={[filters.ageMin || DEFAULT_AGE_MIN, filters.ageMax || DEFAULT_AGE_MAX]}
          onChange={handleAgeRangeChange}
          valueLabelDisplay="auto"
          slots={{ thumb: SliderThumbComponent }}
          defaultValue={[DEFAULT_AGE_MIN, DEFAULT_AGE_MAX]}
          min={DEFAULT_AGE_MIN}
          max={DEFAULT_AGE_MAX}
          marks={[
            {
              value: DEFAULT_AGE_MIN,
              label: `${DEFAULT_AGE_MIN}`,
            },
            {
              value: DEFAULT_AGE_MAX,
              label: `${DEFAULT_AGE_MAX}`,
            },
          ]}
        />
      </FilterItemRow>
    </>
  );

  const closeButton = (
    <IconButton
      aria-label={t("global:close_button_a11y")}
      onClick={onCloseDialog}
      sx={{ color: "var(--mui-palette-grey-500)" }}
    >
      <CloseIcon />
    </IconButton>
  );

  if (isMobile) {
    return (
      <StyledSheet
        anchor="bottom"
        open={isOpen}
        onClose={onCloseDialog}
        onOpen={() => {}}
        disableSwipeToOpen
        slotProps={{ paper: { role: "dialog", "aria-labelledby": titleId } }}
      >
        <Puller />
        <SheetTitle id={titleId}>{t("search:filter_dialog.desktop_title")}</SheetTitle>
        {/* in the corner, level with the drag handle, as on the desktop dialog */}
        <Box sx={{ position: "absolute", right: 8, top: 8 }}>{closeButton}</Box>
        <SheetScrollContent>
          <SheetScrollInner>{filterItems}</SheetScrollInner>
        </SheetScrollContent>
        <SheetActionBar>
          <Button variant="outlined" onClick={handleClearFilters} sx={{ whiteSpace: "nowrap" }}>
            {t("search:form.clear_filters")}
          </Button>
          <Button variant="contained" onClick={handleApplyFilters} sx={{ flex: 1, whiteSpace: "nowrap" }}>
            {t("search:form.submit_button_label")}
          </Button>
        </SheetActionBar>
      </StyledSheet>
    );
  }

  return (
    <StyledDialog
      aria-labelledby={titleId}
      open={isOpen}
      onClose={() => {}}
      title={t("search:filter_dialog.desktop_title")}
    >
      <DialogTitle id={titleId}>{t("search:filter_dialog.desktop_title")}</DialogTitle>
      <Box sx={{ position: "absolute", right: 8, top: 8 }}>{closeButton}</Box>
      <FilterItemsContainer>{filterItems}</FilterItemsContainer>
      <DialogActions sx={{ display: "flex", justifyContent: "space-between" }}>
        <Button onClick={handleClearFilters}>{t("search:form.clear_filters")}</Button>
        <Button onClick={handleApplyFilters} variant="contained">
          {t("search:form.submit_button_label")}
        </Button>
      </DialogActions>
    </StyledDialog>
  );
};

export default FilterDialog;
