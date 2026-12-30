import { styled, Typography } from "@mui/material";
import Alert from "components/Alert";
import HtmlMeta from "components/HtmlMeta";
import StyledLink from "components/StyledLink";
import { Trans, useTranslation } from "i18n";
import { DEFAULT_LOCALE, LOCALE_COOKIE_NAME } from "i18n/locales";
import { AUTH, GLOBAL, LANDING } from "i18n/namespaces";
import { useRouter } from "next/router";
import { useEffect } from "react";
import { dashboardRoute, signupRoute } from "routes";
import { getCookie } from "utils/cookies";
import stringOrFirstString from "utils/stringOrFirstString";

import { useAuthContext } from "../AuthProvider";
import LoginForm from "./LoginForm";

const StyledContent = styled("div")(({ theme }) => ({
  width: "100%",
  height: "100%",
  padding: theme.spacing(0, 2),
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  alignItems: "center",
}));

const StyledFormWrapper = styled("div")(({ theme }) => ({
  backgroundColor: "var(--mui-palette-background-paper)",
  borderRadius: 24,
  padding: theme.spacing(3),
  width: "100%",
  maxWidth: "500px",
  border: "1px solid var(--mui-palette-divider)",
  marginTop: theme.spacing(2),
}));

export default function Login() {
  const { t } = useTranslation([AUTH, GLOBAL, LANDING]);
  const { authState } = useAuthContext();
  const authenticated = authState.authenticated;
  const error = authState.error;

  const router = useRouter();
  const from = stringOrFirstString(router.query.from) ?? dashboardRoute;
  const redirectTo = from === "/" || from === "%2F" ? dashboardRoute : from;

  useEffect(() => {
    if (authenticated) {
      // Get the NEXT_LOCALE cookie to use the user's preferred language
      const nextLocale = getCookie(LOCALE_COOKIE_NAME);

      const targetLocale = nextLocale || router.locale || DEFAULT_LOCALE;

      // Navigate to destination with user's preferred locale
      router.push(redirectTo, undefined, { locale: targetLocale });
    }
  }, [authenticated, router, redirectTo]);

  return (
    <>
      <HtmlMeta title={t("auth:login_page.title")} />
      <StyledContent>
        <StyledFormWrapper>
          <Typography gutterBottom sx={{ fontSize: "1.4rem", fontWeight: "bold" }}>
            {t("auth:login_page.header")}
          </Typography>
          {process.env.NEXT_PUBLIC_COUCHERS_ENV === "preview" && (
            <Typography variant="body2" sx={{ mb: 2, color: "text.secondary" }}>
              <Trans
                t={t}
                i18nKey="auth:login_page.preview_notice"
                components={{
                  liveLink: (
                    <a
                      href="https://couchers.org/login"
                      style={{ color: "var(--mui-palette-primary-main)", textDecoration: "underline" }}
                    />
                  ),
                }}
              />
            </Typography>
          )}
          {error && error !== "logged_out_message" && (
            <Alert severity="error" sx={{ width: "100%" }}>
              {error}
            </Alert>
          )}
          <LoginForm />
          <Typography sx={{ marginTop: 2 }}>
            <Trans
              t={t}
              i18nKey="auth:login_page.no_account_prompt"
              components={{ signupLink: <StyledLink href={signupRoute} /> }}
            />
          </Typography>
        </StyledFormWrapper>
      </StyledContent>
    </>
  );
}
