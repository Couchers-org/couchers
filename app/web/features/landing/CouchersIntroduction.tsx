import { Stack, styled, Typography, useMediaQuery } from "@mui/material";
import Button from "components/Button";
import { Trans, useTranslation } from "i18n";
import { GLOBAL, LANDING } from "i18n/namespaces";
import { useRouter } from "next/router";
import { couchersAppStoreURL, couchersGooglePlayURL, loginRoute, signupRoute, whatIsCouchSurfingRoute } from "routes";
import { theme } from "theme";

function AppStoreBadges({ appStoreHeight = 38 }: { appStoreHeight?: number }) {
  const {
    t,
    i18n: { language: locale },
  } = useTranslation(GLOBAL);
  return (
    <Stack
      direction="row"
      spacing={1}
      sx={{
        marginTop: 2,
        width: "fit-content",
        flexWrap: "wrap",
        maxWidth: "100%",
        rowGap: 1,
      }}
    >
      <a href={couchersAppStoreURL} target="_blank" rel="noopener noreferrer">
        <img
          src={`/img/app-store-badge/${locale}.svg`}
          alt={t("app_store_badge_a11y")}
          style={{
            height: `${appStoreHeight}px`,
            width: "auto",
            display: "block",
          }}
        />
      </a>
      <a href={couchersGooglePlayURL} target="_blank" rel="noopener noreferrer">
        <img
          src={`/img/google-play-badge/${locale}.svg`}
          alt={t("google_play_badge_a11y")}
          style={{
            height: `${appStoreHeight}px`,
            width: "auto",
            display: "block",
          }}
        />
      </a>
    </Stack>
  );
}

const StyledIntroduction = styled("div")({ maxWidth: "34rem", width: "100%" });
const CouchersIntroduction = () => {
  const { t } = useTranslation([GLOBAL, LANDING]);
  const router = useRouter();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const routeToSignupPage = () => {
    router.push(signupRoute);
  };
  const routeToLearnMore = () => {
    router.push(whatIsCouchSurfingRoute);
  };

  return (
    <StyledIntroduction>
      <Typography
        variant="h1"
        sx={{
          lineHeight: 1.04,
          fontSize: { xs: "clamp(2.3rem,5.5vw,4.5rem)", md: "clamp(3.5rem,5.5vw,4.5rem)" },
          textWrap: "balance",
          letterSpacing: "-.04em",
        }}
      >
        {t("landing:introduction_title")}
      </Typography>
      <Typography sx={{ mt: 3, fontSize: { sm: "1.2rem" }, maxWidth: "29rem" }}>
        <Trans i18nKey="landing:introduction_subtitle" components={{ bold: <strong /> }} />
      </Typography>
      <Typography sx={{ mt: 1, fontWeight: 500 }}>{t("landing:introduction_subtitle2")}</Typography>
      <Stack direction="row" sx={{ mt: 3, flexWrap: "wrap", alignItems: "center", gap: 1 }}>
        <Button onClick={routeToSignupPage} size="large">
          {t("global:join_us")}
        </Button>
        <Button
          onClick={() => router.push(loginRoute)}
          size="large"
          sx={{ bgcolor: "background.paper", color: "text.primary", "&:hover": { bgcolor: "background.default" } }}
        >
          {t("global:login")}
        </Button>
        <Button onClick={routeToLearnMore} variant="text" sx={{ color: "inherit" }}>
          {t("global:learn_more")}
        </Button>
      </Stack>
      <AppStoreBadges appStoreHeight={isMobile ? 32 : 38} />
    </StyledIntroduction>
  );
};

export default CouchersIntroduction;
