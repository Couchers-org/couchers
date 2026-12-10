import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authStateKey, userKey } from "features/queryKeys";
import { StatusCode } from "grpc-web";
import { useTranslation } from "i18n";
import { allLanguages } from "i18n/allLanguages";
import { GLOBAL } from "i18n/namespaces";
import Sentry from "platform/sentry";
import { clearStorage, usePersistedState } from "platform/usePersistedState";
import { AuthRes, GetAuthStateRes, SignupFlowRes } from "proto/auth_pb";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TagManager from "react-gtm-module";
import { service } from "service";
import isGrpcError from "service/utils/isGrpcError";
import { getCookie } from "utils/cookies";

/**
 * Sync the NEXT_LOCALE cookie with the user's language preference from the backend
 */
async function syncLanguagePreference() {
  try {
    const accountInfo = await service.account.getAccountInfo();
    const userLanguage = accountInfo.uiLanguagePreference;

    const currentCookieLocale = getCookie("NEXT_LOCALE");

    // Only update cookie if user has a valid language preference and it differs from current cookie
    if (userLanguage && allLanguages.includes(userLanguage) && userLanguage !== currentCookieLocale) {
      document.cookie = `NEXT_LOCALE=${userLanguage}; path=/; max-age=31536000; samesite=lax`;
    }
  } catch (e) {
    // Don't fail login if language sync fails, just log the error
    Sentry.captureException(e, {
      tags: {
        component: "auth/useAuthStore",
        action: "syncLanguagePreference",
      },
    });
  }
}

type Session = GetAuthStateRes.AsObject;

const LOGGED_OUT: Session = { loggedIn: false };

function readSaved<T>(key: string, fallback: T): T {
  try {
    const saved = window.localStorage.getItem(key);
    return saved === null ? fallback : JSON.parse(saved);
  } catch {
    return fallback;
  }
}

// The last session we heard about, so pages can render logged in before the server answers
function getSavedSession(): Session {
  if (typeof window === "undefined") return LOGGED_OUT;
  const userId = readSaved<number | null>("auth.userId", null);
  if (!readSaved("auth.authenticated", false) || !userId) return LOGGED_OUT;
  return { loggedIn: true, authRes: { userId, jailed: readSaved("auth.jailed", false) } };
}

function saveSession(session: Session) {
  window.localStorage.setItem("auth.authenticated", JSON.stringify(session.loggedIn));
  window.localStorage.setItem("auth.userId", JSON.stringify(session.authRes?.userId ?? null));
  window.localStorage.setItem("auth.jailed", JSON.stringify(session.authRes?.jailed ?? false));
}

export default function useAuthStore() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flowState, setFlowState] = usePersistedState<SignupFlowRes.AsObject | null>("auth.flowState", null);

  //this is used to set the current user in the user cache
  //may as well not waste the api call since it is needed for userId
  const queryClient = useQueryClient();

  // Who's logged in comes from the server, since logging in or out in another tab or site changes the
  // session without telling this one. Checked on load (the saved session is only a first guess) and
  // whenever the tab regains focus.
  const { data: session = LOGGED_OUT } = useQuery({
    queryKey: [authStateKey],
    queryFn: async () => {
      const res = await service.user.getAuthState();
      // the native app decides when it's logged out: its session cookie can lag behind ours after login
      if (!res.loggedIn && window.ReactNativeWebView) {
        return queryClient.getQueryData<Session>([authStateKey]) ?? res;
      }
      saveSession(res);
      return res;
    },
    // stale straight away, so it's checked with the server on mount
    initialData: getSavedSession,
    // logged out visitors aren't checked, so public pages don't make the call
    enabled: (query) => !!query.state.data?.loggedIn,
    refetchOnWindowFocus: true,
    // a saved answer could name a previous user
    meta: { persist: false },
  });

  const setSession = useCallback(
    async (newSession: Session) => {
      // a check that started before this change would otherwise overwrite it when it finishes
      await queryClient.cancelQueries({ queryKey: [authStateKey] });
      saveSession(newSession);
      queryClient.setQueryData([authStateKey], newSession);
    },
    [queryClient],
  );

  const authenticated = session.loggedIn;
  const userId = session.authRes?.userId ?? null;
  const jailed = session.authRes?.jailed ?? false;

  // Cached data belongs to whoever was logged in when it was fetched
  const previousUserId = useRef(userId);
  useEffect(() => {
    if (previousUserId.current !== null && userId !== null && previousUserId.current !== userId) {
      queryClient.resetQueries({ predicate: (query) => query.queryKey[0] !== authStateKey });
    }
    previousUserId.current = userId;
  }, [userId, queryClient]);

  const { t } = useTranslation(GLOBAL);
  const fatalErrorMessage = useRef(t("error.fatal_message"));
  const authActions = useMemo(
    () => ({
      authError(message: string) {
        setError(message);
      },
      clearError() {
        setError(null);
      },
      async logout() {
        setError(null);
        setLoading(true);
        try {
          await service.user.logout();
        } catch (e) {
          Sentry.captureException(e, {
            tags: {
              component: "auth/useAuthStore",
              action: "logout",
            },
          });
          setError(isGrpcError(e) ? e.message : fatalErrorMessage.current);
        }
        // Always clear local auth state even if the backend call failed
        // (e.g. session cookie not yet available in a new WebView context)
        await setSession(LOGGED_OUT);
        Sentry.setUser({ id: undefined });
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: "LOGOUT" }));
        }
        clearStorage();
        setLoading(false);
      },
      async passwordLogin({
        username,
        password,
        rememberDevice,
      }: {
        username: string;
        password: string;
        rememberDevice: boolean;
      }) {
        setError(null);
        setLoading(true);
        try {
          const auth = await service.user.passwordLogin(username, password, rememberDevice);
          Sentry.setUser({ id: auth.userId.toString() });

          // Sync user's language preference with NEXT_LOCALE cookie
          await syncLanguagePreference();

          await setSession({ loggedIn: true, authRes: { userId: auth.userId, jailed: auth.jailed } });

          // Notify mobile app that login succeeded
          if (window.ReactNativeWebView) {
            window.ReactNativeWebView.postMessage(
              JSON.stringify({
                type: "LOGIN_SUCCESS",
                userId: auth.userId,
                jailed: auth.jailed,
              }),
            );
          }
        } catch (e) {
          // Wrong password / account not found are normal login outcomes, not bugs - don't spam Sentry with them
          if (!(isGrpcError(e) && e.code === StatusCode.NOT_FOUND)) {
            Sentry.captureException(e, {
              tags: {
                component: "auth/useAuthStore",
                action: "passwordLogin",
              },
            });
          }
          setError(isGrpcError(e) ? e.message : fatalErrorMessage.current);
        }
        setLoading(false);
      },
      async updateSignupState(state: SignupFlowRes.AsObject) {
        setFlowState(state);
        if (state.authRes) {
          setFlowState(null);
          // The backend only returns authRes in the response that completes the signup, so this fires once per signup
          TagManager.dataLayer({
            dataLayer: {
              event: "sign_up",
              signupMethod: "email",
              userId: state.authRes.userId,
              "gtm.elementUrl": `${window.location.hostname}${window.location.pathname}`,
            },
          });
          await authActions.firstLogin(state.authRes!);
          return;
        }
      },
      async firstLogin(res: AuthRes.AsObject) {
        setError(null);
        Sentry.setUser({ id: res.userId.toString() });

        // Sync user's language preference with NEXT_LOCALE cookie
        await syncLanguagePreference();

        await setSession({ loggedIn: true, authRes: { userId: res.userId, jailed: res.jailed } });

        // Notify mobile app that signup/login succeeded
        // Note: No credentials sent here since firstLogin is called after signup flow
        // where we don't have access to the original password
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(
            JSON.stringify({
              type: "LOGIN_SUCCESS",
              userId: res.userId,
              jailed: res.jailed,
            }),
          );
        }
      },
      async updateJailStatus() {
        setError(null);
        setLoading(true);
        try {
          const res = await service.jail.getIsJailed();
          const current = queryClient.getQueryData<Session>([authStateKey]);
          if (!res.isJailed) {
            Sentry.setUser({ id: res.user.userId.toString() });
            queryClient.setQueryData(userKey(res.user.userId), res.user);
            await setSession({ loggedIn: true, authRes: { userId: res.user.userId, jailed: false } });
          } else if (current?.authRes) {
            await setSession({ loggedIn: true, authRes: { ...current.authRes, jailed: true } });
          }
        } catch (e) {
          Sentry.captureException(e, {
            tags: {
              component: "auth/useAuthStore",
              action: "updateJailStatus",
            },
          });
          setError(isGrpcError(e) ? e.message : fatalErrorMessage.current);
        }
        setLoading(false);
      },
    }),
    //note: there should be no dependencies on the state or t, or
    //some useEffects will break. Eg. the token login in Login.tsx
    [setSession, setFlowState, queryClient],
  );

  return {
    authActions,
    authState: {
      authenticated,
      error,
      jailed,
      loading,
      userId,
      flowState,
    },
  };
}

export type AuthStoreType = ReturnType<typeof useAuthStore>;
