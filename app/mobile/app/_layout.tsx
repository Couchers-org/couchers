import "react-native-reanimated";
import "@/i18n";
import "@/service/sentry";
import "@/service/updateExtraParams";

import {
  Ubuntu_300Light,
  Ubuntu_300Light_Italic,
  Ubuntu_400Regular,
  Ubuntu_400Regular_Italic,
  Ubuntu_500Medium,
  Ubuntu_500Medium_Italic,
  Ubuntu_700Bold,
  Ubuntu_700Bold_Italic,
  useFonts,
} from "@expo-google-fonts/ubuntu";
import * as Sentry from "@sentry/react-native";
import * as Notifications from "expo-notifications";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { useColorScheme } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import DevSettingsButton from "@/components/DevSettingsButton";
import OfflineBanner from "@/components/OfflineBanner";
import { hydrateUrlOverrides } from "@/config/urls";
import { AuthProvider, useAuthContext } from "@/features/auth/AuthContext";
import NativeUpdatePrompt from "@/features/diagnostics/NativeUpdatePrompt";
import { useNativeDiagnostics } from "@/features/diagnostics/useNativeDiagnostics";
import FeatureFlagProvider, {
  useFeatureFlagsReady,
} from "@/features/experimentation/FeatureFlagProvider";
import { handleForegroundNotification } from "@/features/notifications/foregroundNotificationHandler";
import { NetworkStatusProvider } from "@/features/network/NetworkStatusContext";
import { useNotificationObserver } from "@/features/notifications/useNotificationObserver";
import { useRegisterPushNotifications } from "@/features/notifications/useRegisterPushNotifications";
import { appVariant } from "@/service/buildInfo";
import { reconfigureApiClient } from "@/service/client";

// The app's only notification handler: setting another one anywhere replaces this one
Notifications.setNotificationHandler({
  handleNotification: handleForegroundNotification,
});

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

function NotificationObserver() {
  useNotificationObserver();
  return null;
}

function RootNavigator({ fontsLoaded }: { fontsLoaded: boolean }) {
  const { authenticated, checkedAuthStatus } = useAuthContext();
  const featuresReady = useFeatureFlagsReady();
  const isReady = fontsLoaded && checkedAuthStatus && featuresReady;

  useEffect(() => {
    if (isReady) {
      SplashScreen.hideAsync();
    }
  }, [isReady]);

  if (!isReady) {
    return null;
  }

  // Using Stack.Protected with guard prop is the recommended Expo Router pattern
  // for auth flows. When the guard condition changes, Expo Router automatically:
  // - Removes screens that are no longer accessible
  // - Resets the navigation state appropriately
  // - Prevents back navigation to screens that shouldn't be accessible
  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={authenticated}>
          <Stack.Screen name="(tabs)" />
        </Stack.Protected>
        <Stack.Protected guard={!authenticated}>
          <Stack.Screen name="login" />
          <Stack.Screen name="signup" />
          <Stack.Screen name="complete-password-reset" />
        </Stack.Protected>
        {/* Accessible regardless of auth state */}
        <Stack.Screen name="confirm-email" />
        <Stack.Screen name="dev-settings" options={{ presentation: "modal" }} />
      </Stack>
      {/* Rendered alongside the Stack so it only acts once there's a navigator: a
          notification tap that cold-starts the app is otherwise lost. */}
      {authenticated && <NotificationObserver />}
    </>
  );
}

const sentryEnabled = appVariant === "production" || appVariant === "staging";

function RootLayout() {
  const colorScheme = useColorScheme();
  const [fontsLoaded] = useFonts({
    Ubuntu_300Light,
    Ubuntu_300Light_Italic,
    Ubuntu_400Regular,
    Ubuntu_400Regular_Italic,
    Ubuntu_500Medium,
    Ubuntu_500Medium_Italic,
    Ubuntu_700Bold,
    Ubuntu_700Bold_Italic,
  });

  // Load any persisted backend URL override and re-point the gRPC client before
  // rendering, so the first auth check and webview loads hit the chosen backend.
  const [configLoaded, setConfigLoaded] = useState(false);
  useEffect(() => {
    hydrateUrlOverrides().then(() => {
      reconfigureApiClient();
      setConfigLoaded(true);
    });
  }, []);

  if (!fontsLoaded || !configLoaded) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <ThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
        {/* Set status bar style based on theme: dark icons for light mode, light icons for dark mode */}
        <StatusBar style={colorScheme === "dark" ? "light" : "dark"} />
        <AuthProvider>
          <FeatureFlagProvider>
            <NetworkStatusProvider>
              <PushNotificationsRegistrar />
              <OfflineBanner>
                <RootNavigator fontsLoaded={fontsLoaded} />
              </OfflineBanner>
              <DevSettingsButton />
            </NetworkStatusProvider>
          </FeatureFlagProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

export default sentryEnabled ? Sentry.wrap(RootLayout) : RootLayout;

function PushNotificationsRegistrar() {
  useRegisterPushNotifications();
  const { prompt, dismiss } = useNativeDiagnostics();
  return <NativeUpdatePrompt prompt={prompt} onDismiss={dismiss} />;
}
