import { Alert, styled } from "@mui/material";
import CircularProgress from "components/CircularProgress";
import HtmlMeta from "components/HtmlMeta";
import { useFeatureFlagsReady } from "features/experimentation/FeatureFlagProvider";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { StatusCode } from "grpc-web";
import { useTranslation } from "i18n";
import { YEAR_RECAP } from "i18n/namespaces";
import { useMemo } from "react";

import { getSlides } from "./slideList";
import StoryPlayer from "./StoryPlayer";
import { useIsYearRecapEnabled, useYearRecap } from "./useYearRecap";

const StyledPage = styled("div")(({ theme }) => ({
  paddingBlock: theme.spacing(3),
  display: "flex",
  justifyContent: "center",
}));

export default function YearRecapPage() {
  const { t } = useTranslation(YEAR_RECAP);
  const flagsReady = useFeatureFlagsReady();
  const isEnabled = useIsYearRecapEnabled();
  const { data: recap, isLoading, error } = useYearRecap();
  // members without a recap get the same message as when it's off
  const isAvailable = isEnabled && error?.code !== StatusCode.NOT_FOUND;
  const { data: user } = useCurrentUser();
  const slides = useMemo(() => (recap ? getSlides(recap) : []), [recap]);
  // just the first name, as on a postcard
  const name = user?.name.split(" ")[0] ?? "";

  if (!flagsReady || (isEnabled && isLoading)) {
    return (
      <StyledPage>
        <CircularProgress />
      </StyledPage>
    );
  }

  return (
    <StyledPage>
      <HtmlMeta title={t("page_title", { year: recap?.year ?? "" })} />
      {!isAvailable ? (
        <Alert severity="info">{t("unavailable_message")}</Alert>
      ) : error || !recap ? (
        <Alert severity="error">{t("load_error_message")}</Alert>
      ) : (
        <StoryPlayer recap={recap} slides={slides} name={name} />
      )}
    </StyledPage>
  );
}
