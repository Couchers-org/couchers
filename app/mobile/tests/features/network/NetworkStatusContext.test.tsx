import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as Network from "expo-network";
import { ReactNode } from "react";

import {
  NetworkStatusProvider,
  useNetworkStatus,
} from "@/features/network/NetworkStatusContext";

jest.mock("expo-network", () => ({
  getNetworkStateAsync: jest.fn(),
  addNetworkStateListener: jest.fn(),
}));

globalThis.fetch = jest.fn() as jest.MockedFunction<typeof fetch>;

function wrapper({ children }: { children: ReactNode }) {
  return <NetworkStatusProvider>{children}</NetworkStatusProvider>;
}

describe("NetworkStatusContext", () => {
  let emitNetworkState: (state: Network.NetworkState) => void;

  beforeEach(() => {
    jest.clearAllMocks();

    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    });
    (Network.addNetworkStateListener as jest.Mock).mockImplementation(
      (listener) => {
        emitNetworkState = listener;
        return { remove: jest.fn() };
      },
    );
    (globalThis.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 204,
    });
  });

  afterEach(() => {
    jest.clearAllTimers();
  });

  it("is online when connected and internet reachable", async () => {
    const { result } = renderHook(() => useNetworkStatus(), { wrapper });

    await act(async () => {
      jest.advanceTimersByTime(100);
    });

    expect(result.current.isOffline).toBe(false);
  });

  it("is offline when the device has no connection at startup", async () => {
    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: false,
      isInternetReachable: false,
    });

    const { result } = renderHook(() => useNetworkStatus(), { wrapper });

    await waitFor(() => {
      expect(result.current.isOffline).toBe(true);
    });
  });

  it("is offline when connected to network without internet access", async () => {
    const { result } = renderHook(() => useNetworkStatus(), { wrapper });

    await act(async () => {
      jest.advanceTimersByTime(100);
    });

    // Update the mock to return no internet BEFORE emitting the event
    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: true,
      isInternetReachable: false,
    });

    act(() => {
      emitNetworkState({ isConnected: true, isInternetReachable: false });
    });

    await waitFor(() => {
      expect(result.current.isOffline).toBe(true);
    });
  });

  it("detects when internet disappears despite network connection", async () => {
    const { result } = renderHook(() => useNetworkStatus(), { wrapper });

    await act(async () => {
      jest.advanceTimersByTime(100);
    });

    expect(result.current.isOffline).toBe(false);

    // Network is connected but internet check fails (hotspot with no actual internet)
    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    });
    (globalThis.fetch as jest.Mock).mockRejectedValue(new Error("Network error"));

    act(() => {
      emitNetworkState({ isConnected: true, isInternetReachable: true });
    });

    await waitFor(() => {
      expect(result.current.isOffline).toBe(true);
    });
  });

  it("follows connection state changes", async () => {
    const { result } = renderHook(() => useNetworkStatus(), { wrapper });

    await act(async () => {
      jest.advanceTimersByTime(100);
    });

    // Go offline
    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: false,
    });

    act(() => {
      emitNetworkState({ isConnected: false });
    });

    await waitFor(() => {
      expect(result.current.isOffline).toBe(true);
    });

    // Come back online
    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    });
    (globalThis.fetch as jest.Mock).mockResolvedValue({ ok: true, status: 204 });

    act(() => {
      emitNetworkState({ isConnected: true, isInternetReachable: true });
    });

    await waitFor(() => {
      expect(result.current.isOffline).toBe(false);
    });
  });

  it("can recheck connection on demand", async () => {
    const { result } = renderHook(() => useNetworkStatus(), { wrapper });

    await act(async () => {
      jest.advanceTimersByTime(100);
    });

    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: false,
    });

    act(() => {
      emitNetworkState({ isConnected: false });
    });

    await waitFor(() => {
      expect(result.current.isOffline).toBe(true);
    });

    // Recheck with connection restored
    (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({
      isConnected: true,
      isInternetReachable: true,
    });
    (globalThis.fetch as jest.Mock).mockResolvedValue({ ok: true, status: 204 });

    await act(async () => {
      await result.current.recheck();
    });

    await waitFor(() => {
      expect(result.current.isOffline).toBe(false);
    });
  });

  it("assumes online without a provider", () => {
    const { result } = renderHook(() => useNetworkStatus());

    expect(result.current.isOffline).toBe(false);
  });

  it("retries multiple connectivity endpoints", async () => {
    (globalThis.fetch as jest.Mock)
      .mockRejectedValueOnce(new Error("First endpoint failed"))
      .mockResolvedValueOnce({ ok: true, status: 204 });

    const { result } = renderHook(() => useNetworkStatus(), { wrapper });

    await act(async () => {
      jest.advanceTimersByTime(100);
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    expect(result.current.isOffline).toBe(false);
  });
});
