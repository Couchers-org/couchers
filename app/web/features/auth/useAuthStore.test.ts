import { captureException } from "@sentry/nextjs";
import { focusManager } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Empty } from "google-protobuf/google/protobuf/empty_pb";
import { StatusCode } from "grpc-web";
import { useClearablePersistedState } from "platform/usePersistedState";
import TagManager from "react-gtm-module";
import { service } from "service";

import wrapper from "../../test/hookWrapper";
import { addDefaultUser } from "../../test/utils";
import useAuthStore from "./useAuthStore";

jest.mock("@sentry/nextjs", () => ({
  captureException: jest.fn(),
  setUser: jest.fn(),
}));

const getUserMock = service.user.getUser as jest.Mock;
const getCurrentUserMock = service.user.getCurrentUser as jest.Mock;
const passwordLoginMock = service.user.passwordLogin as jest.Mock;
const getIsJailedMock = service.jail.getIsJailed as jest.Mock;
const logoutMock = service.user.logout as jest.Mock;
const getAccountInfoMock = service.account.getAccountInfo as jest.Mock;
const captureExceptionMock = captureException as jest.Mock;
const dataLayerMock = TagManager.dataLayer as jest.Mock;

describe("useClearablePersistedState hook", () => {
  it("uses a default value", () => {
    const defaultValue = "Test string";
    const { result } = renderHook(() => useClearablePersistedState("key", defaultValue));
    expect(result.current[0]).toBe(defaultValue);
  });

  it("saves then loads a value", () => {
    const value = { test: "Test string" };
    const { result } = renderHook(() => useClearablePersistedState("key", { test: "" }));
    expect(result.current[0]).toStrictEqual({ test: "" });
    act(() => result.current[1](value));
    expect(result.current[0]).toStrictEqual(value);
    expect(localStorage.getItem("key")).toBe(JSON.stringify(value));
    const { result: result2 } = renderHook(() => useClearablePersistedState("key", { test: "" }));
    expect(result2.current[0]).toStrictEqual(value);
  });

  it("saves then loads a value from sessionStorage", () => {
    const value = { test: "session test" };
    const { result } = renderHook(() => useClearablePersistedState("key", { test: "" }, "sessionStorage"));
    expect(result.current[0]).toStrictEqual({ test: "" });
    act(() => result.current[1](value));
    expect(result.current[0]).toStrictEqual(value);
    expect(sessionStorage.getItem("key")).toBe(JSON.stringify(value));
    const { result: result2 } = renderHook(() => useClearablePersistedState("key", { test: "" }, "sessionStorage"));
    expect(result2.current[0]).toStrictEqual(value);
  });

  it("clears a value", () => {
    const { result } = renderHook(() => useClearablePersistedState("key", { test: "" }, "sessionStorage"));
    expect(result.current[0]).toStrictEqual({ test: "" });
    act(() => result.current[2]());
    expect(result.current[0]).toStrictEqual(undefined);
    expect(sessionStorage.getItem("key")).toBe(null);
  });
});

describe("useAuthStore hook", () => {
  it("sets and clears an error", async () => {
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    act(() => result.current.authActions.authError("error1"));
    expect(result.current.authState.error).toBe("error1");
    act(() => result.current.authActions.clearError());
    expect(result.current.authState.error).toBeNull();
  });

  it("logs out", async () => {
    logoutMock.mockResolvedValue(new Empty());
    addDefaultUser();
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    expect(result.current.authState.authenticated).toBe(true);
    await act(() => result.current.authActions.logout());
    expect(result.current.authState.authenticated).toBe(false);
    expect(result.current.authState.error).toBeNull();
    expect(result.current.authState.userId).toBeNull();
  });

  it("clears sessionStorage on logout", async () => {
    logoutMock.mockResolvedValue(new Empty());
    addDefaultUser();
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    expect(result.current.authState.authenticated).toBe(true);
    sessionStorage.setItem("test key", "test value");
    expect(sessionStorage.length).toBe(1);
    await act(() => result.current.authActions.logout());
    expect(sessionStorage.length).toBe(0);
  });
});

describe("passwordLogin action", () => {
  it("sets authenticated correctly", async () => {
    passwordLoginMock.mockResolvedValue({ userId: 1, jailed: false });
    getUserMock.mockResolvedValue(defaultUser);
    getAccountInfoMock.mockResolvedValue({ uiLanguagePreference: "en" });
    const { result } = renderHook(() => useAuthStore(), {
      wrapper,
    });
    expect(result.current.authState.authenticated).toBe(false);
    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );
    expect(result.current.authState.authenticated).toBe(true);
  });

  it("sets NEXT_LOCALE cookie from user's language preference after login", async () => {
    passwordLoginMock.mockResolvedValue({ userId: 1, jailed: false });
    getUserMock.mockResolvedValue(defaultUser);
    getAccountInfoMock.mockResolvedValue({ uiLanguagePreference: "es" });

    // Mock document.cookie getter and setter
    const cookieGetter = jest.fn(() => "");
    const cookieSetter = jest.fn();
    Object.defineProperty(document, "cookie", {
      get: cookieGetter,
      set: cookieSetter,
      configurable: true,
    });

    const { result } = renderHook(() => useAuthStore(), { wrapper });

    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );

    expect(cookieSetter).toHaveBeenCalledWith("NEXT_LOCALE=es; path=/; max-age=31536000; samesite=lax");
  });

  it("does not update NEXT_LOCALE cookie if it matches user's language preference", async () => {
    passwordLoginMock.mockResolvedValue({ userId: 1, jailed: false });
    getUserMock.mockResolvedValue(defaultUser);
    getAccountInfoMock.mockResolvedValue({ uiLanguagePreference: "fr" });

    // Mock document.cookie with existing NEXT_LOCALE=fr
    const cookieGetter = jest.fn(() => "NEXT_LOCALE=fr");
    const cookieSetter = jest.fn();
    Object.defineProperty(document, "cookie", {
      get: cookieGetter,
      set: cookieSetter,
      configurable: true,
    });

    const { result } = renderHook(() => useAuthStore(), { wrapper });

    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );

    // Cookie should not be set since it already matches
    expect(cookieSetter).not.toHaveBeenCalled();
  });

  it("handles syncLanguagePreference errors gracefully", async () => {
    passwordLoginMock.mockResolvedValue({ userId: 1, jailed: false });
    getUserMock.mockResolvedValue(defaultUser);
    getAccountInfoMock.mockRejectedValue(new Error("Network error"));

    const { result } = renderHook(() => useAuthStore(), { wrapper });

    // Should still authenticate even if language sync fails
    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );

    expect(result.current.authState.authenticated).toBe(true);
  });

  it("sets error correctly for login fail", async () => {
    passwordLoginMock.mockRejectedValue({
      code: StatusCode.PERMISSION_DENIED,
      message: "Invalid username or password.",
    });
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    expect(result.current.authState.authenticated).toBe(false);
    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );
    expect(result.current.authState.authenticated).toBe(false);
    expect(result.current.authState.error).toBe("Invalid username or password.");
  });

  it("does not report wrong username/password to Sentry", async () => {
    passwordLoginMock.mockRejectedValue({
      code: StatusCode.NOT_FOUND,
      message: "Wrong username/email or password.",
    });
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );
    expect(result.current.authState.error).toBe("Wrong username/email or password.");
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("does not report account not found to Sentry", async () => {
    passwordLoginMock.mockRejectedValue({
      code: StatusCode.NOT_FOUND,
      message: "An account with that username or email was not found.",
    });
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );
    expect(result.current.authState.error).toBe("An account with that username or email was not found.");
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it("still reports unexpected login errors to Sentry", async () => {
    passwordLoginMock.mockRejectedValue({
      code: StatusCode.UNKNOWN,
      message: "Something went wrong.",
    });
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    await act(() =>
      result.current.authActions.passwordLogin({
        password: "pass",
        username: "user",
        rememberDevice: true,
      }),
    );
    expect(result.current.authState.error).toBe("Something went wrong.");
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });
});

describe("firstLogin action", () => {
  it("sets state correctly", async () => {
    getAccountInfoMock.mockResolvedValue({ uiLanguagePreference: "en" });
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    expect(result.current.authState.error).toBe(null);
    expect(result.current.authState.userId).toBe(null);
    expect(result.current.authState.jailed).toBe(false);
    expect(result.current.authState.authenticated).toBe(false);
    await act(() =>
      result.current.authActions.firstLogin({
        userId: 55,
        jailed: false,
      }),
    );
    expect(result.current.authState.error).toBe(null);
    await waitFor(() => expect(result.current.authState.userId).toBe(55));
    expect(result.current.authState.jailed).toBe(false);
    expect(result.current.authState.authenticated).toBe(true);
  });

  it("sets NEXT_LOCALE cookie from user's language preference on first login", async () => {
    getAccountInfoMock.mockResolvedValue({ uiLanguagePreference: "de" });

    // Mock document.cookie
    const cookieGetter = jest.fn(() => "");
    const cookieSetter = jest.fn();
    Object.defineProperty(document, "cookie", {
      get: cookieGetter,
      set: cookieSetter,
      configurable: true,
    });

    const { result } = renderHook(() => useAuthStore(), { wrapper });

    await act(() =>
      result.current.authActions.firstLogin({
        userId: 55,
        jailed: false,
      }),
    );

    expect(cookieSetter).toHaveBeenCalledWith("NEXT_LOCALE=de; path=/; max-age=31536000; samesite=lax");
  });
});

describe("updateSignupState action", () => {
  it("sets state correctly if in progress", async () => {
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    expect(result.current.authState.error).toBe(null);
    expect(result.current.authState.userId).toBe(null);
    expect(result.current.authState.jailed).toBe(false);
    expect(result.current.authState.authenticated).toBe(false);
    expect(result.current.authState.flowState).toBe(null);
    await act(() =>
      result.current.authActions.updateSignupState({
        flowToken: "dummy-token",
        email: "test@example.com",
        needBasic: false,
        needAccount: true,
        needFeedback: false,
        needVerifyEmail: true,
        needMotivations: true,
        needAcceptCommunityGuidelines: true,
      }),
    );
    expect(result.current.authState.error).toBe(null);
    expect(result.current.authState.userId).toBe(null);
    expect(result.current.authState.jailed).toBe(false);
    expect(result.current.authState.authenticated).toBe(false);
    expect(result.current.authState.flowState?.flowToken).toBe("dummy-token");
    expect(dataLayerMock).not.toHaveBeenCalled();
  });

  it("sets state correctly if success", async () => {
    getAccountInfoMock.mockResolvedValue({ uiLanguagePreference: "en" });
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    expect(result.current.authState.error).toBe(null);
    expect(result.current.authState.userId).toBe(null);
    expect(result.current.authState.jailed).toBe(false);
    expect(result.current.authState.authenticated).toBe(false);
    expect(result.current.authState.flowState).toBe(null);
    await act(() =>
      result.current.authActions.updateSignupState({
        flowToken: "",
        authRes: {
          userId: 51,
          jailed: false,
        },
        email: "test@example.com",
        needBasic: false,
        needAccount: false,
        needFeedback: false,
        needVerifyEmail: false,
        needMotivations: false,
        needAcceptCommunityGuidelines: false,
      }),
    );
    expect(result.current.authState.error).toBe(null);
    expect(result.current.authState.userId).toBe(51);
    expect(result.current.authState.jailed).toBe(false);
    expect(result.current.authState.authenticated).toBe(true);
    expect(result.current.authState.flowState).toBe(null);
    expect(dataLayerMock).toHaveBeenCalledTimes(1);
    expect(dataLayerMock).toHaveBeenCalledWith({
      dataLayer: expect.objectContaining({ event: "sign_up", signupMethod: "email", userId: 51 }),
    });
  });
});

describe("updateJailStatus action", () => {
  it("sets jailed to true for jailed user", async () => {
    getIsJailedMock.mockResolvedValue({ isJailed: true });
    addDefaultUser();
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    await act(() => result.current.authActions.updateJailStatus());
    expect(result.current.authState.jailed).toBe(true);
    expect(result.current.authState.authenticated).toBe(true);
  });
  it("sets jailed to false for non-jailed user", async () => {
    getIsJailedMock.mockResolvedValue({ isJailed: false, user: defaultUser });
    getCurrentUserMock.mockResolvedValue({});
    addDefaultUser();
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    await act(() => result.current.authActions.updateJailStatus());
    expect(result.current.authState.jailed).toBe(false);
    expect(result.current.authState.authenticated).toBe(true);
  });
});

describe("following the session", () => {
  const getAuthStateMock = service.user.getAuthState as jest.Mock;
  const sessionFor = (userId: number) => ({ loggedIn: true, authRes: { userId, jailed: false } });

  afterEach(() => {
    delete window.ReactNativeWebView;
    focusManager.setFocused(undefined);
  });

  it("switches to the session's user when another tab logged in as someone else", async () => {
    addDefaultUser(183);
    getAuthStateMock.mockResolvedValue(sessionFor(141));

    const { result } = renderHook(() => useAuthStore(), { wrapper });

    await waitFor(() => expect(result.current.authState.userId).toBe(141));
    expect(localStorage.getItem("auth.userId")).toBe("141");
  });

  it("checks again when the tab regains focus", async () => {
    addDefaultUser(183);
    getAuthStateMock.mockResolvedValue(sessionFor(183));
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    await waitFor(() => expect(getAuthStateMock).toHaveBeenCalledTimes(1));

    getAuthStateMock.mockResolvedValue(sessionFor(141));
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    await waitFor(() => expect(result.current.authState.userId).toBe(141));
  });

  it("logs out when the session has ended", async () => {
    addDefaultUser();
    getAuthStateMock.mockResolvedValue({ loggedIn: false });

    const { result } = renderHook(() => useAuthStore(), { wrapper });

    await waitFor(() => expect(result.current.authState.authenticated).toBe(false));
    expect(result.current.authState.userId).toBeNull();
  });

  it("leaves logging out to the native app, whose session cookie can lag after login", async () => {
    window.ReactNativeWebView = {
      injectedObjectJson: () => JSON.stringify({ isNativeEmbed: true }),
      postMessage: jest.fn(),
    };
    addDefaultUser();
    getAuthStateMock.mockResolvedValue({ loggedIn: false });

    const { result } = renderHook(() => useAuthStore(), { wrapper });

    await waitFor(() => expect(getAuthStateMock).toHaveBeenCalled());
    expect(result.current.authState.authenticated).toBe(true);
    expect(logoutMock).not.toHaveBeenCalled();
  });

  it("stays logged out when a check that started earlier finishes after logging out", async () => {
    addDefaultUser();
    let finishCheck: (session: unknown) => void = () => {};
    getAuthStateMock.mockReturnValue(new Promise((resolve) => (finishCheck = resolve)));
    const { result } = renderHook(() => useAuthStore(), { wrapper });
    await waitFor(() => expect(getAuthStateMock).toHaveBeenCalled());

    await act(() => result.current.authActions.logout());
    await act(async () => finishCheck(sessionFor(1)));

    expect(result.current.authState.authenticated).toBe(false);
  });

  it("doesn't ask when logged out", () => {
    renderHook(() => useAuthStore(), { wrapper });

    expect(getAuthStateMock).not.toHaveBeenCalled();
  });
});
