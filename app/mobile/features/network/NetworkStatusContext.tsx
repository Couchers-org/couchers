import * as Network from "expo-network";
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type NetworkStatusContextValue = {
  isOffline: boolean;
  recheck: () => Promise<void>;
};

const NetworkStatusContext = createContext<NetworkStatusContextValue>({
  isOffline: false,
  recheck: async () => {},
});

// Lightweight public endpoints to test actual internet connectivity
// These are small, fast, and highly available
const CONNECTIVITY_CHECK_URLS = [
  "https://www.google.com/generate_204", // Returns 204 No Content
  "https://www.cloudflare.com/", // Fallback
];

const POLL_INTERVAL_MS = 10000; // Check every 10 seconds
const DEBOUNCE_DELAY_MS = 500; // Wait 500ms before updating state to avoid flicker
const CONNECTIVITY_TIMEOUT_MS = 3000; // 3 second timeout for connectivity check

async function isConnectedToInternet(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    // If the device reports no connection, it's definitely offline
    if (state.isConnected === false) {
      return false;
    }

    // For Android, if isInternetReachable is explicitly false, it's offline
    // (iOS always has isInternetReachable === isConnected)
    if (state.isInternetReachable === false) {
      return false;
    }

    // Device reports a connection; verify by attempting to reach the internet
    // This catches cases where the device is connected to WiFi/hotspot but has no actual internet
    for (const url of CONNECTIVITY_CHECK_URLS) {
      try {
        const response = await Promise.race([
          fetch(url, { method: "HEAD" }),
          new Promise<Response>((_, reject) =>
            setTimeout(
              () => reject(new Error("Connectivity check timeout")),
              CONNECTIVITY_TIMEOUT_MS,
            ),
          ),
        ]);
        // Any successful response means we have internet
        if (response.ok || response.status === 204) {
          return true;
        }
      } catch {
        // Try next URL
        continue;
      }
    }

    // All connectivity checks failed
    return false;
  } catch {
    // If we can't determine state, assume online (safer for UX)
    return true;
  }
}

export function NetworkStatusProvider({ children }: { children: ReactNode }) {
  const [isOffline, setIsOffline] = useState(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const updateOfflineState = useCallback((offline: boolean) => {
    // Debounce state changes to avoid flicker
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      setIsOffline(offline);
    }, DEBOUNCE_DELAY_MS);
  }, []);

  const recheck = useCallback(async () => {
    const isConnected = await isConnectedToInternet();
    updateOfflineState(!isConnected);
  }, [updateOfflineState]);

  useEffect(() => {
    // Initial check
    void recheck();

    // Listen for network state changes
    const subscription = Network.addNetworkStateListener(() => {
      void recheck();
    });

    // Periodic polling to catch delayed state changes (hotspot internet disappearing, etc)
    pollIntervalRef.current = setInterval(() => {
      void recheck();
    }, POLL_INTERVAL_MS);

    return () => {
      subscription.remove();
      if (pollIntervalRef.current !== null) {
        clearInterval(pollIntervalRef.current);
      }
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [recheck]);

  const value = useMemo(() => ({ isOffline, recheck }), [isOffline, recheck]);

  return (
    <NetworkStatusContext.Provider value={value}>
      {children}
    </NetworkStatusContext.Provider>
  );
}

export function useNetworkStatus() {
  return useContext(NetworkStatusContext);
}
