# Profile Redesign

Todos for the profile redesign, in the order we plan to build them. Each item is meant to be one small PR. Tick items off as they merge.

Design canvas: https://claude.ai/artifact/5TNzzDbecW4bmQGXLvKJUy (not set in stone, we'll adjust as needed with each smaller PR)

The native app shows the web profile, so web changes cover mobile too.

## 1. Quick wins

- [x] **Profile box header:** soft card (1px border, radius 16, no shadow), round photo, teal pin before the city, "@username · local time", teal couch and pin icons for hosting and meetup status.
- [x] **Three stat boxes:** references count (links to the References tab), last active and "Coucher since", in one bordered row. Long values wrap, never truncate.
- [x] **Hosting and meetup status in one centred row** (`nabramow/profile-improve-3`), between the badges and the buttons, instead of two left-aligned lines after them. Wraps to a second centred line in longer languages, never cut short.

## 2. Trust signals in the overview (inside today's tabs)

- [ ] **Latest reference preview card** with "Read all N references", switching to the References tab. Hidden when there are no references.
- [x] **"Staying with X" teaser** (`nabramow/profile-improve-3`): one grey essentials line under hosting status, e.g. "Private space · up to 2 guests · Accepts last minute requests", left out for people who can't host. Not a link to the Home tab yet.
- [x] **Response rate in the header** (`nabramow/profile-improve-3`): one grey sentence with a speech-bubble icon, e.g. "Usually replies in 2 hours to 1 day", closing off the box after Add friend and Report, instead of label/value rows under a divider.
- [ ] **Connections card:** one card with two versions. On someone else's profile, friends in common (call `ListMutualFriends` from the web, avatars via `useLiteUsers`), hidden when there are none or when logged out. On your own profile, "Your connections": friend count, avatar stack, "N new friend requests · Review". Replaces the outlined "My connections" button in `Overview.tsx`.
- [ ] **Profile completeness on your own profile:** a "% done" scale (e.g. "Your profile is 70% complete") with the next steps to finish it.
  - **Depends on hosting:** if you can or may host, My home counts towards the %; if you can't host, it doesn't, so non-hosts aren't marked down for it.
  - **Uses the backend's rules, not copies of them:** `has_completed_profile` (photo + about me ≥ `COMPLETED_PROFILE_MINIMUM_CHAR_LENGTH`, 150) and the new `has_completed_my_home` (about my home ≥ `COMPLETED_MY_HOME_MINIMUM_CHAR_LENGTH`, 50). Expose these (or the minimums) to your own profile from the backend; today `has_completed_my_home` is only on search results and the web hardcodes 150 in `profileAboutMeMinLength`.
  - **Includes the minimum alert:** while the profile is below the minimum, show the existing "Please write at least N more characters to unlock messaging and requests" / "Please add a photo" alert (`EditProfile.tsx`) inside the card, since that's what blocks messages, requests, comments and events.
- [x] **Action buttons** (`nabramow/profile-improve-3`): Request to stay (contained), Message (outlined); Add friend, Report or Block and (for moderators) the admin gear in one row of small grey buttons under the status lines. Report is now a real button, so it can be reached with the keyboard.

## 3. Restyle each section (still in tabs)

- [ ] **"Who is X?":** full bio in larger type, Mansalva title, free time and additional info in two columns, details box with dotted rows.
- [ ] **"Staying with X" (Home tab):** host's own text first, House rules callout, Hosting preferences and My home lists showing every field.
- [ ] **References, backend:** add `hosting_city` to `Reference` (join `HostRequest` in `ListReferences`, no lazy loading). Exposes stay cities publicly, so confirm with Aapeli first.
- [ ] **References, frontend:** type label pills, "Mika stayed with Sophie in Lyon" sentences, latest 3 then "Show all N references".
- [ ] **Travel card:** smaller map, "Travelled to" clamped to 2 lines with "Show all N".

## 4. Edit one section at a time

Today you edit your whole profile on one page with "about" and "home" tabs. Instead, each section of your own profile gets its own Edit button that opens only that section's fields, and saves only them.

- [x] **Hosting and meetup status, in place** (`nabramow/profile-improve-3`): on your own profile the statuses look as visitors see them, with one small ▾ at the end; tapping the row opens a panel (bottom sheet on mobile, dialog on desktop) with both as option lists, and picking one saves straight away (status-only save, shown immediately, rolled back with an error if it fails). No new strings.
- [ ] **Edit "Who is X?":** bio, free time, additional information.
- [ ] **Edit details:** languages, grew up in, occupation, education.
- [ ] **Edit "Staying with X":** about my home, sleeping arrangement, local area, house rules.
- [ ] **Edit Hosting preferences and My home** answers.
- [ ] **Edit travel:** regions lived in and travelled to.
- [ ] **Retire the full edit page,** or keep it as a fallback, once every section can be edited on its own.

## 5. One-page profile (behind a GrowthBook flag)

- [ ] **One page, no tabs:** sections stacked with stable ids. Old tab URLs (`/user/:username/home`, `/references`) scroll to `#home` / `#references` instead of 404ing.
- [ ] **Desktop layout:** sticky left panel (~330px) and content column (max 700px).
- [x] **Mobile sticky bottom action bar** (`nabramow/profile-improve-3`, shipped on the tabbed profile, no flag): hosting and meetup status stacked on the left, a round Message icon button and Request on the right, as in the design. Sits above the bottom navigation and cookie banner; the box drops its own Message and Request on phones; hidden on your own profile and while writing a request or message.
- [ ] **Message compose in the left panel** on desktop, and as a bottom sheet on mobile.
- [ ] **Remove the flag** once it's been live for everyone.

## Related, outside the profile

- [ ] **"My connections" in the avatar menu**, after Profile, with the pending friend request count badge (`useNotifications()`). Can ship any time.

## Later

- [ ] "My Home" photos, up to 3 (#10091)
- [ ] Request to stay in the left panel, like Message
- [ ] Active public trips on the profile
