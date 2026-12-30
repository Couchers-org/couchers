import { styled } from "@mui/material";
import HtmlMeta from "components/HtmlMeta";
import HeroImageAttribution from "features/dashboard/Hero/HeroImageAttribution";
import CouchersIntroduction from "features/landing/CouchersIntroduction";
import { useTranslation } from "i18n";
import { AUTH, GLOBAL } from "i18n/namespaces";
import { useRouter } from "next/router";
import Sentry from "platform/sentry";
import { useEffect } from "react";
import { signupRoute } from "routes";
import { service } from "service";
import isGrpcError from "service/utils/isGrpcError";
import stringOrFirstString from "utils/stringOrFirstString";

import { useAuthContext } from "../auth/AuthProvider";

const StyledContent = styled("div")(({ theme }) => ({
  display: "flex",
  position: "relative",
  alignItems: "center",
  minHeight: "clamp(26rem,42vw,36rem)",
  borderRadius: 28,
  marginTop: theme.spacing(3),
  padding: "clamp(24px,6vw,80px)",
  background:
    'linear-gradient(90deg,rgb(13 24 26 / 65%),rgb(15 29 31 / 28%) 65%,transparent),url("/img/hero/2048.jpeg") center 54% / cover',
  color: "var(--mui-palette-common-white)",
  [theme.breakpoints.down("sm")]: {
    backgroundPosition: "62% center",
    borderRadius: 20,
    paddingBottom: theme.spacing(6),
  },
}));

export default function HeroSection() {
  const { t } = useTranslation([AUTH, GLOBAL]);
  const router = useRouter();
  const { authState, authActions } = useAuthContext();
  const urlToken = stringOrFirstString(router.query.token);

  useEffect(() => {
    authActions.clearError();
  }, [authActions]);

  useEffect(() => {
    if (authState.error) window.scroll({ top: 0, behavior: "smooth" });
  }, [authState.error]);

  useEffect(() => {
    (async () => {
      if (urlToken) {
        try {
          authActions.updateSignupState(await service.auth.signupFlowEmailToken(urlToken));
        } catch (err) {
          Sentry.captureException(err, {
            tags: {
              component: "auth/signup/Signup",
            },
          });
          authActions.authError(isGrpcError(err) ? err.message : t("global:error.fatal_message"));
          router.push(signupRoute);
          return;
        }
      }
    })();
    // next-router-mock router isn't memoized, so putting router in the dependencies
    // causes infinite looping in tests
  }, [urlToken, authActions, t]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <HtmlMeta title={t("global:join_us")} />
      <StyledContent>
        <CouchersIntroduction />
        <HeroImageAttribution />
      </StyledContent>
    </>
  );
}
