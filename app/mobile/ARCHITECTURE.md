# Mobile App Architecture Overview

## TL;DR

The Couchers mobile app is a **React Native shell that wraps the Next.js web app in WebViews**. This lets us reuse 95%+ of our codebase while providing native features like push notifications and tab navigation. The main complexity is keeping the mobile tab navigation in sync with the web app's internal navigation.

## Contents

- [Why This Approach?](#why-this-approach)
  - [What I would do differently](#what-i-would-do-differently-nicole-note)
- [Architecture](#architecture)
  - [How Web and Mobile Talk to Each Other](#how-web-and-mobile-talk-to-each-other)
  - [Routing](#routing)
  - [Authentication Sync](#authentication-sync)
  - [Key Components](#key-components)
- [Common Issues & Solutions](#common-issues--solutions)
- [Debugging](#debugging)
- [Testing Checklist](#testing-checklist)
- [Future Improvements (Not Planned)](#future-improvements-not-planned)

## Why This Approach?

### ✅ Benefits

- **Rapid development**: Build features once, works on web + mobile
- **Feature parity**: Mobile automatically gets all web features
- **Single codebase**: Bug fixes apply to both platforms
- **Faster releases**: No need to rebuild features for mobile

### ⚠️ Trade-offs

- **Memory overhead**: Each tab has its own WebView (~50-100MB each)
- **Brief visual flash**: Sometimes visible when first loading a detail page (new WebView instance mounting)
- **Sync complexity**: Two navigation systems must stay coordinated
- **Not "truly native"**: Won't feel as smooth as a pure native app

### What I would do differently (Nicole note)

For any future dev volunteers reading this: the big trade-off in this app was wrapping the web app in WebViews instead of making it fully native. We chose WebViews because we have very limited developer capacity and didn't want to maintain a second app.

Keeping routing and login state in sync between the app and the website took a lot of fiddly code (see [How Web and Mobile Talk to Each Other](#how-web-and-mobile-talk-to-each-other)). That's tech debt, but it isn't what stops us going native.

The real blocker is sharing two things with the web app instead of keeping copies in sync:

- **Translations:** the web's text lives in `app/web/features/*/locales` and volunteers translate it on Weblate. Native screens need the same text. Copying the files would mean they drift as soon as Weblate updates the web's copy. The app's own `i18n/locales` only covers the few native-only screens.
- **The API layer:** the web's `service/` functions are plain TypeScript on the same gRPC libraries the app uses, so they'd work in the app as they are. But the app can't import them from the web project, so today it has its own trimmed copy (`service/client.ts`), which has already started to differ from the web's.

So the first step towards native is moving translations and the API layer somewhere both web and mobile import from, such as a shared package. After that, screens can move to native one at a time.

## Architecture

```
┌───────────────────┐                                ┌───────────────────┐
│ Website (Next.js) │ ── (1) postMessage ──────────> │ Native app        │
│ in a WebView      │                                │ (React Native)    │
│                   │ <─ (2) injected JS ─────────── │                   │
│                   │                                │                   │
│                   │ ·· (3) URL changed ··········> │                   │
│                   │                                │                   │
└───────────────────┘                                └───────────────────┘
```

### How Web and Mobile Talk to Each Other

The app and the website run side by side, but neither can call the other's code directly. They cooperate in three ways:

```
┌────────────────────────┐                                    ┌────────────────────────┐
│ Website (Next.js)      │                                    │ Native app             │
│ inside a WebView       │ ── (1) postMessage ──────────────> │ (React Native)         │
│                        │                                    │                        │
│                        │ <─ (2) injected JavaScript ─────   │                        │
│                        │                                    │                        │
│                        │ ·· (3) URL changed ··············> │                        │
│                        │                                    │                        │
└────────────────────────┘                                    └────────────────────────┘
```

1. **Website → app: `postMessage`.** Inside the app, the website has an extra object, `window.ReactNativeWebView`. It sends JSON messages with a `type`, e.g. `{ type: "HAPTIC_IMPACT" }`. Most go through `sendToNative()` in `web/utils/nativeLink.ts`. The app handles them in `handleMessage` in `components/WebEmbed.tsx`.
2. **App → website: injected JavaScript.** The app can't call the website's functions, but it can run JavaScript inside the page. It runs `window.postMessage(...)`, so the website receives an ordinary browser message, e.g. `{ type: "MOBILE_NAVIGATE", path: "/messages" }`.
3. **The app watches the URL.** Every time the page in a WebView changes, the WebView reports the new URL (`onNavigationStateChange`). The website sends nothing for this. It's how the app follows navigation that happens inside the website (`hooks/useWebNavigation.ts`).

There's also a one-off flag at startup: the app passes `isNativeEmbed` into the page, so the website knows it's inside the app (see [isNativeEmbed](#isnativeembed)).

#### All messages

**Website → app**

- `LOGIN_SUCCESS` / `LOGOUT`: keep the app's login state in sync (sent from `web/features/auth/useAuthStore.ts`)
- `COLOR_SCHEME_CHANGE`: dark mode changed (`web/components/NativeColorSchemeSync.tsx`)
- `LANGUAGE_CHANGE`: language picker used, so tab labels update straight away
- `NATIVE_BACK`: the website's back button was tapped. The app goes back in the WebView or returns to the tab the user came from
- `REQUEST_IMAGE_PICK`: open the native photo picker (the browser's file picker crashes in WebViews)
- `REQUEST_ADD_TO_CALENDAR`: add an event to the phone's calendar
- `REQUEST_SHARE_IMAGE`: open the native share sheet
- `REQUEST_REVIEW`: show the store's rating prompt
- `HAPTIC_IMPACT`: vibrate, e.g. on pull to refresh

**App → website**

- `MOBILE_NAVIGATE`: go to a page with the website's own router (no reload). Received in `web/components/NativeMobileNavigationHandler.tsx`
- `MOBILE_REFRESH`: refetch the page's data when its screen comes back into view
- `IMAGE_PICK_RESULT`: the photo the user picked, as base64. Received in `web/utils/nativeLink.ts`

The app also injects plain JavaScript without a message: a fake Escape key press to close open menus, `history.back()` for Android's back button, and `window.location.href = ...` to open a page from a push notification.

To add a message: add its type to `MessageType` and a helper in `web/utils/nativeLink.ts`, then handle it in `handleMessage` in `WebEmbed.tsx`.

#### Example: picking a photo (request and reply)

```
Website                                  Native app
   ┬                                          ┬
   │                                          │
   │─ REQUEST_IMAGE_PICK ────────────────────>│
   │                                          │
   │                                          │  (opens photo library)
   │                                          │
   │<─ IMAGE_PICK_RESULT (base64) ────────────│
   │                                          │
   │  (uploads it as a File)                  │
   │                                          │
```

#### Example: navigation goes both ways

Solid arrows are messages; the dotted arrow is the app noticing a URL change.

Tapping a tab (app leads):

```
Website                                  Native app
   ┬                                          ┬
   │                                          │
   │                                          │  (user taps Messages tab)
   │                                          │
   │<─ MOBILE_NAVIGATE /messages ─────────────│
   │                                          │
   │  (router.push, no reload)                │
   │                                          │
   │· URL changed: /messages ················>│
   │                                          │
   │                                          │  (matches the in-flight target,
   │                                          │   so it does nothing)
   │                                          │
```

Tapping a link inside the website (website leads):

```
Website                                  Native app
   ┬                                          ┬
   │                                          │
   │  (user taps a profile)                   │
   │                                          │
   │· URL changed: /users/123 ···············>│
   │                                          │
   │                                          │  (opens a detail screen,
   │                                          │   no tab highlighted)
   │                                          │
```

#### Avoiding loops

Because navigation goes both ways, it can loop: the app sends `MOBILE_NAVIGATE`, the URL changes, the app thinks the user navigated, and so on. The guards:

- **In-flight marker:** before sending `MOBILE_NAVIGATE`, the app stores the destination in `syncTargetPathRef`. When a URL change matches it, the app knows it caused the change, clears the marker and does nothing else. While it's set, unrelated URL changes are ignored.
- **Skip if already there:** neither side navigates if it's already on the target page.
- **Ignore iOS repeats:** after going back, iOS's WebView sometimes reports the old URL again. `skipNextDetailRef` drops that one event.

Login has a similar race. See [Authentication Sync](#authentication-sync).

### Routing

**The challenge**: Two different routing systems that need to stay in sync.

#### Web App

- File-based (Next.js): `pages/[locale]/users/[id].tsx`
- URLs always have locales: `/en/dashboard`, `/de/users/123`
- Client-side routing is very fast (no reload)

#### Mobile App

- File-based (Expo Router): `app/(tabs)/[...slug].tsx`
- Routes never have locales: `/dashboard`, `/users/123`
- i18n managed separately, not via URLs

#### Route Types

**Tab routes** (show in bottom nav):

- `/(tabs)/dashboard.tsx` → Dashboard
- `/(tabs)/search.tsx` → Search
- `/(tabs)/messages.tsx` → Messages
- etc.

**Catch-all routes** (full-screen, no tabs):

- `/(tabs)/[...slug].tsx` → Everything else (profiles, message threads, etc.)
- Has `href: null` so it doesn't show in tab bar
- Has `animation: "none"` to reduce visual jank

#### Critical: Exact Route Matching

Must match tabs exactly, not nested paths:

```typescript
// ❌ WRONG - catches nested paths
if (path.startsWith("/messages")) return "messages";

// ✅ CORRECT - only matches the tab
if (path === "/messages" || path.startsWith("/messages?")) return "messages";
```

Why: `/messages/chats/123` should go to the catch-all screen, not the messages tab.

### Authentication Sync

Auth state exists in three places that must stay in sync:

1. **Backend session cookie** (gRPC backend)
2. **Native mobile state** (`AuthContext` - shows/hides login screen)
3. **WebView storage** (cookies + localStorage)

**How it works**:

- `sharedCookiesEnabled` means WebView and native app share cookies
- Web app sends `postMessage` when auth changes
- Mobile app updates its auth state; `Stack.Protected` handles navigation to/from login
- On login, `waitForSessionSync` polls `getAuthState` until the session cookie syncs from `WKHTTPCookieStore` to `NSHTTPCookieStorage` (iOS only; this sync gets progressively slower after each login/logout cycle)
- On logout, WebEmbed ignores `LOGOUT` messages within 5s of the last login (`lastLoginTimeRef`) and re-checks `getAuthState` before calling `markLoggedOut` — both guard against false-alarm logouts caused by the cookie sync race
- `markLoggedOut` is idempotent (guarded by `isAuthenticatedRef`) so concurrent calls from multiple tab WebViews are safe

### Key Components

#### WebEmbed (`components/WebEmbed.tsx`)

Wraps the React Native WebView and handles:

- Loading the web app with proper URLs
- Syncing when the mobile route changes
- Two-way messages with the website (see [How Web and Mobile Talk to Each Other](#how-web-and-mobile-talk-to-each-other))

**Critical setting**: `sharedCookiesEnabled={true}` keeps auth working.

#### useWebNavigation (`hooks/useWebNavigation.ts`)

The "glue" that keeps mobile tabs in sync with web navigation:

**When web navigates** (user clicks link):

- Detects which page is showing in the WebView
- Maps web URL to a tab route and calls `router.navigate()` to keep tab highlights in sync
- Detail pages (profiles, events, etc.) navigate to `[...slug]` so no tab is highlighted; when the tab regains focus it calls `prepareGoBack()` + `webviewRef.goBack()` — the browser's bfcache restores the exact previous page state (scroll position, pagination) rather than remounting from scratch

**Key insight**: Must strip locale prefixes before mobile navigation:

```typescript
// Web URL:    /en/users/123
// Mobile URL: /users/123  (no locale!)
```

#### Global State (`state/webViewState.ts`)

Shared refs across all WebView instances:

- `lastMobileNavigationRef` - the last route the app navigated to itself (currently written but not read; the loop guard is the per-instance `syncTargetPathRef`)
- `lastLoginTimeRef` - timestamp of last `LOGIN_SUCCESS`; used by the LOGOUT handler to ignore false-alarm logouts during iOS cookie sync (see Auth Sync below)
- `dispatchEscapeRef` - lets the tab bar close open menus on any tab press
- `detailRouteOriginRef` - the tab path that most recently triggered a detail-page navigation; read by `[...slug]` to navigate back to the correct tab when the user taps back with no WebView history

Each `WebEmbed` instance also has its own **per-instance** `currentWebPathRef` (inside `useWebNavigation`) that tracks that tab's current URL independently. This is intentional — a shared global ref caused cross-tab contamination where one tab's navigation would corrupt another tab's sync checks.

**Note**: You may occasionally see a brief flash when first navigating to a detail page, since `[...slug]` mounts a fresh WebView. On return, the tab's WebView uses native back navigation (`goBack()`) so the bfcache restores the previous page state exactly — including pagination and scroll position.

#### ProfileSheet

Tapping a user avatar or name opens their profile in a bottom sheet (MUI Drawer) instead of navigating away, preserving the current page behind it. It's a web component, used in the app and on the website at mobile widths (under 900px), via `useOpensProfileSheet()`. In the app it also avoids extra WebView navigation. Key files: `features/profile/ProfileSheet.tsx`, `ProfileSheetContext.tsx`, `hooks/useOpensProfileSheet.ts`, `components/ProfileLink/ProfileLink.tsx`.

#### isNativeEmbed

The web app detects when it's running in the mobile app via `window.isNativeEmbed` (set by WebEmbed). Use the `useIsNativeEmbed()` hook to conditionally hide features that don't make sense in mobile, like "open in new tab" icons or external link behavior.

## Common Issues & Solutions

### 1. Tabs highlight incorrectly

**Problem**: Profile page shows with search tab highlighted

**Cause**: Forgot to strip locale prefix before `router.push()`

```typescript
// ❌ router.push("/en/users/123")  // Locale prefix won't match!
// ✅ router.push("/users/123")     // Strips locale first
```

### 2. Infinite navigation loops

**Problem**: App freezes, keeps navigating back and forth

**Cause**: Sync loop - mobile nav triggers WebView sync, which triggers mobile nav...

**Solution**: Set `syncTargetPathRef` before sending `MOBILE_NAVIGATE`, and treat the matching URL change as an echo, not a user navigation. See [Avoiding loops](#avoiding-loops).

### 3. Auth state out of sync

**Problem**: Logged in on web but mobile shows login screen (or vice versa)

**Solutions**:

- Verify `sharedCookiesEnabled={true}` on WebView
- Check postMessage handler is set up correctly
- Ensure web app sends `LOGIN_SUCCESS` / `LOGOUT` messages
- Confirm session cookie has correct domain/path

### 4. Back button on detail pages goes to the wrong place

**Problem**: User navigates from the search tab to a profile, then taps the back button — it goes to the dashboard instead of returning to search.

**Solution**: `[...slug].tsx` uses `key={path}` on `WebEmbed` so each detail page gets a fresh WebView (no stale history from the previous detail page). Back buttons call `sendNativeBack()` in the web app; the native handler in `WebEmbed` calls `webviewRef.goBack()` when the WebView has history. When it has no history (fresh WebView), `onNativeBackFallback` reads `detailRouteOriginRef` — which was set to the originating tab when the detail navigation fired — and calls `router.navigate(origin)` to return to the correct tab.

### 5. Stale content (wrong version numbers, old data)

**Problem**: WebView shows outdated content

**Cause**: Aggressive caching

**Solution**:

```typescript
<WebView
  cacheEnabled={true}
  cacheMode="LOAD_DEFAULT"  // Revalidates, not "LOAD_CACHE_ELSE_NETWORK"
/>
```

## Debugging

### WebView Inspector

- **iOS**: Safari → Develop → [Device] → [App]
- **Android**: Chrome → `chrome://inspect` → Devices

Lets you see console.logs, inspect DOM, debug JavaScript in the WebView.

### Add Logging

```typescript
if (__DEV__) {
  console.log("WebView navigated to:", navState.url);
  console.log("Target route:", targetRoute, "vs current:", currentRoute);
  console.log("lastMobileNavigationRef:", lastMobileNavigationRef.current);
}
```

### Verify Route Mapping

Test that paths map to the right routes:

```typescript
getRouteNameForPath("/en/dashboard"); // "dashboard" ✓
getRouteNameForPath("/en/users/123"); // "[...slug]" ✓
getRouteNameForPath("/messages/chats/456"); // "[...slug]" NOT "messages"! ✓
```

## Testing Checklist

When making navigation or auth changes, verify:

**Navigation**:

- [ ] Tab to tab (all combinations work)
- [ ] Tab to non-tab (search → profile, dashboard → message thread)
- [ ] Non-tab to non-tab (profile → another profile)
- [ ] Back button (Android hardware button)
- [ ] Swipe back (iOS gesture)

**Auth**:

- [ ] Login on web → mobile state updates
- [ ] Logout on web → redirects to login screen
- [ ] Session persists after app restart
- [ ] NEXT_LOCALE cookie persists

**Locale**:

- [ ] Change language → persists across screens
- [ ] Language persists after restart

## Future Improvements (Not Planned)

These could improve UX but add significant complexity:

1. **Single shared WebView**: Use one WebView for all screens
   - Pros: Better memory usage, smoother transitions
   - Cons: Tab state not preserved, complex state management

2. **Native key screens**: Build profile/messages natively
   - Pros: Best performance, truly native feel
   - Cons: Code duplication, maintenance burden

3. **WebView pool**: Reuse instances instead of one per screen
   - Pros: Better memory usage
   - Cons: Very complex lifecycle management

## Conclusion

This hybrid approach prioritizes **development speed and code reuse** over native performance. It's the right choice for a small team that needs to move fast and maintain feature parity across platforms.

The key to making it work:

1. **Locale handling**: Always strip locales before mobile navigation
2. **Sync loop prevention**: Track mobile-initiated navigations
3. **Exact route matching**: Don't let nested paths match parent tabs
4. **Auth synchronization**: Keep cookies shared and postMessage flowing

Good luck! 🚀
