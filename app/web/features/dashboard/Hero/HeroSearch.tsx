import { Box, styled, Typography } from "@mui/material";
import LocationAutocomplete from "components/LocationAutocomplete";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { DASHBOARD } from "i18n/namespaces";
import { useRouter } from "next/router";
import { useTranslation } from "next-i18next";
import { HostingStatus } from "proto/api_pb";
import { useTransition } from "react";
import { useForm } from "react-hook-form";
import { routeToSearch } from "routes";
import { bboxToCoordinates, GeocodeResult } from "utils/hooks";
import { firstName } from "utils/names";
import { useIsNativeEmbed } from "utils/nativeLink";

const StyledSearchBoxContainer = styled("form")({
  color: "var(--mui-palette-common-white)",
  width: "100%",
  maxWidth: 500,
  "& .MuiFormHelperText-root:not(.Mui-error)": { display: "none" },
  "& .MuiFormHelperText-root.Mui-error": {
    color: "var(--mui-palette-text-primary)",
    backgroundColor: "var(--mui-palette-background-paper)",
    borderRadius: 14,
    padding: "8px 14px",
    margin: "8px 0 0",
    width: "fit-content",
  },
});

export default function HeroSearch() {
  const { t } = useTranslation(DASHBOARD);
  const { data: user } = useCurrentUser();
  const router = useRouter();
  const searchInputId = "hero-search-input";
  const isNativeEmbed = useIsNativeEmbed();
  const [, startTransition] = useTransition();

  const {
    control,
    formState: { errors },
  } = useForm<{ location: GeocodeResult }>({ mode: "onChange" });

  return (
    <StyledSearchBoxContainer>
      <Typography
        variant="h2"
        component="label"
        htmlFor={searchInputId}
        sx={{
          display: "block",
          marginBottom: "24px",
          letterSpacing: "-.035em",
          textShadow: "0 1px 12px #14242433",
          fontSize: { xs: "1.9rem", sm: "clamp(34px,3.4vw,47px)" },
          lineHeight: 1.12,
          textWrap: "balance",
        }}
      >
        {user?.name ? t("destination_prompt", { name: firstName(user.name) }) : t("search_input_label")}
      </Typography>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          marginTop: 1,
        }}
      >
        <LocationAutocomplete
          control={control}
          name="location"
          id={searchInputId}
          variant="outlined"
          placeholder={t("search_input_label")}
          defaultValue={""}
          onChange={(value) => {
            if (value && value.bbox && value.simplifiedName) {
              const newBbox = bboxToCoordinates(value.bbox);
              const searchRouteWithSearchQuery = routeToSearch({
                location: value.simplifiedName,
                hostingStatus: [HostingStatus.HOSTING_STATUS_CAN_HOST, HostingStatus.HOSTING_STATUS_MAYBE],
                bbox: newBbox,
              });

              // Use startTransition in WebView to allow autocomplete to complete before navigation
              if (isNativeEmbed) {
                startTransition(() => {
                  router.push(searchRouteWithSearchQuery);
                });
              } else {
                router.push(searchRouteWithSearchQuery);
              }
            }
          }}
          fieldError={errors.location?.message}
          disableRegions
          autocompleteContext="hero-search"
          sx={{
            "& .MuiOutlinedInput-root": {
              borderRadius: "32px",
              minHeight: 58,
              paddingInlineStart: 2,
              boxShadow: "0 4px 22px #0001",
              "& fieldset": { border: "none" },
            },
            width: "100%",
            maxWidth: "650px",
          }}
        />
      </Box>
    </StyledSearchBoxContainer>
  );
}
