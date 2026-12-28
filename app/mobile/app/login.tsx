import { Href, useFocusEffect, useRouter } from "expo-router";
import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import { useCallback, useEffect, useState } from "react";
import {
  BackHandler,
  Linking,
  Platform,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import LoadError from "@/components/LoadError";
import { getWebBaseUrl } from "@/config/urls";
import { useAuthContext } from "@/features/auth/AuthContext";
import { useNetworkStatus } from "@/features/network/NetworkStatusContext";
import { loginRoute } from "@/routes";
import client from "@/service/client";
import { lastLoginTimeRef } from "@/state/webViewState";
import { theme } from "@/theme";
import { applyWebColorScheme } from "@/utils/applyWebColorScheme";
import { shouldLimitToAppBoundDomains } from "@/utils/appBoundDomains";
import { applicationNameForUserAgent } from "@/utils/userAgent";
import { isUnsafeUrl, shouldLoadInWebView } from "@/utils/webViewUrlUtils";

// Polls getAuthState until the session cookie has synced from WKHTTPCookieStore
// to NSHTTPCookieStorage. New WebViews (sharedCookiesEnabled) read from
// NSHTTPCookieStorage, so success here means the dashboard tab will have the cookie.
// iOS's sync is progressively slower after each login/logout cycle, so we use
// 10 attempts. If all fail we proceed anyway — WebEmbed's LOGOUT grace period
// handles any false-alarm logouts from tab WebViews that load before the sync.
async function waitForSessionSync(
  attempts = 10,
  delayMs = 300,
): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, delayMs));
    try {
      const res = await client.auth.getAuthState(new Empty());
      if (res.toObject().loggedIn) return true;
    } catch {
      // network hiccup — keep retrying
    }
  }
  return false;
}

export default function LoginScreen() {
  const WEB_BASE_URL = getWebBaseUrl();
  const { markAuthenticated, markLoggedOut, setUserId, setJailed } =
    useAuthContext();
  const router = useRouter();
  const colorScheme = useColorScheme();
  const [webViewKey, setWebViewKey] = useState<number>(0);
  const [hasError, setHasError] = useState(false);
  const { isOffline } = useNetworkStatus();

  useEffect(() => {
    if (!isOffline) {
      setHasError(false);
    }
  }, [isOffline]);

  // Prevent Android back button from navigating away from login screen
  useFocusEffect(
    useCallback(() => {
      const onBackPress = () => true;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        onBackPress,
      );
      return () => subscription.remove();
    }, []),
  );

  const backgroundColor =
    colorScheme === "dark"
      ? theme.palette.common.black
      : theme.palette.common.white;

  const handleMessage = async (event: { nativeEvent: { data: string } }) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);

      if (data.type === "LOGIN_SUCCESS") {
        setUserId(data.userId);
        setJailed(data.jailed || false);
        await waitForSessionSync();
        // Proceed regardless of sync result. If the cookie hasn't synced to
        // NSHTTPCookieStorage yet, WebEmbed's LOGOUT grace period will catch
        // any false-alarm LOGOUT messages from tab WebViews.
        lastLoginTimeRef.current = Date.now();
        markAuthenticated();
        router.replace("/(tabs)/dashboard" as Href);
      } else if (data.type === "LOGOUT") {
        // Clear mobile auth state and reset the WebView to drop history
        await markLoggedOut();
        setWebViewKey((k: number): number => k + 1);
      } else if (data.type === "COLOR_SCHEME_CHANGE") {
        applyWebColorScheme(data.mode);
      }
    } catch (error) {
      // Silently ignore non-JSON messages (expected from browser/WebView internals)
      if (__DEV__) {
        console.debug("LoginScreen: Ignoring non-JSON message", error);
      }
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor }}>
      {hasError ? (
        <LoadError onRetry={() => setHasError(false)} />
      ) : (
        <WebView
          key={webViewKey}
          source={{ uri: WEB_BASE_URL + loginRoute }}
          applicationNameForUserAgent={applicationNameForUserAgent}
          injectedJavaScriptObject={{ isNativeEmbed: true }}
          sharedCookiesEnabled
          limitsNavigationsToAppBoundDomains={shouldLimitToAppBoundDomains(
            WEB_BASE_URL,
          )}
          // On the new architecture an unset rate reaches iOS as 0, killing scroll momentum.
          decelerationRate={Platform.OS === "ios" ? "normal" : undefined}
          webviewDebuggingEnabled={
            process.env.EXPO_PUBLIC_COUCHERS_ENV !== "prod"
          }
          onMessage={handleMessage}
          onError={() => setHasError(true)}
          renderError={() => {
            setHasError(true);
            return <View />;
          }}
          onShouldStartLoadWithRequest={(event) => {
            if (isUnsafeUrl(event.url)) {
              return false;
            }
            if (shouldLoadInWebView(event.url, WEB_BASE_URL)) {
              return true;
            }
            Linking.openURL(event.url).catch(() => {});
            return false;
          }}
          onOpenWindow={(syntheticEvent) => {
            const { targetUrl } = syntheticEvent.nativeEvent;
            if (
              !shouldLoadInWebView(targetUrl, WEB_BASE_URL) &&
              !isUnsafeUrl(targetUrl)
            ) {
              Linking.openURL(targetUrl).catch(() => {});
            }
          }}
        />
      )}
    </SafeAreaView>
  );
}
