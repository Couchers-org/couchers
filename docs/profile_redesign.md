# Profile Redesign

Todos for the profile redesign, in the order we plan to build them. Each item is meant to be one small PR. Tick items off as they merge.

Design canvas: https://claude.ai/artifact/5TNzzDbecW4bmQGXLvKJUy (not set in stone, we'll adjust as needed with each smaller PR)

The native app shows the web profile, so web changes cover mobile too.

## 1. Quick wins

- [x] **Profile box header:** soft card (1px border, radius 16, no shadow), round photo, teal pin before the city, "@username · local time", teal couch and pin icons for hosting and meetup status.
- [x] **Three stat boxes:** references count (links to the References tab), last active and "Coucher since", in one bordered row. Long values wrap, never truncate.

## 2. Trust signals in the overview (inside today's tabs)

- [ ] **Latest reference preview card** with "Read all N references", switching to the References tab. Hidden when there are no references.
- [ ] **"Staying with X" teaser:** one essentials line (sleeping privacy, max guests, last-minute) linking to the Home tab.
- [ ] **Connections card:** one card with two versions. On someone else's profile, friends in common (call `ListMutualFriends` from the web, avatars via `useLiteUsers`), hidden when there are none or when logged out. On your own profile, "Your connections": friend count, avatar stack, "N new friend requests · Review". Replaces the outlined "My connections" button in `Overview.tsx`.
- [ ] **Profile completeness on your own profile:** a "% done" scale (e.g. "Your profile is 70% complete") with the next steps to finish it.
  - **Depends on hosting:** if you can or may host, My home counts towards the %; if you can't host, it doesn't, so non-hosts aren't marked down for it.
  - **Uses the backend's rules, not copies of them:** `has_completed_profile` (photo + about me ≥ `COMPLETED_PROFILE_MINIMUM_CHAR_LENGTH`, 150) and the new `has_completed_my_home` (about my home ≥ `COMPLETED_MY_HOME_MINIMUM_CHAR_LENGTH`, 50). Expose these (or the minimums) to your own profile from the backend; today `has_completed_my_home` is only on search results and the web hardcodes 150 in `profileAboutMeMinLength`.
  - **Includes the minimum alert:** while the profile is below the minimum, show the existing "Please write at least N more characters to unlock messaging and requests" / "Please add a photo" alert (`EditProfile.tsx`) inside the card, since that's what blocks messages, requests, comments and events.
- [ ] **Action buttons:** Request to stay (contained), Message (outlined), Add friend and Report as small grey text buttons.

## 3. Restyle each section (still in tabs)

- [x] **Section titles** (`nabramow/profile-headings`): "Who is X?", "Staying with X" and "References" in Mansalva (30px mobile, 38px desktop, orange), with the bio straight under "Who is X?". Other headings are 17px bold sub-headings, sitting 6px above their text. No divider lines inside a section, only spacing; the bio is 18px (line height 1.7) and other text 16px (1.6). The full Mansalva font is bundled from `resources/fonts/mansalva` as "Mansalva Full"; the logo keeps its own small "Couchers.org" subset. Mansalva has no Cyrillic, Hebrew, Arabic or CJK letters, so those languages fall back to Ubuntu.
- [x] **"Who is X?"** (`nabramow/profile-headings`): full bio in larger type, Mansalva title, photos as small thumbnails under the bio (no "Photos" heading; 4 across, 3 on phones), then the details box (quick facts before the longer text), then free time and additional info in two columns when both are short (300 characters or less each), otherwise full width one under the other. The details box has dotted rows and leaves out grew up in, occupation and education when empty, and drops "Coucher since", which is already in the stat boxes.
- [x] **"Staying with X" (Home tab)** (`nabramow/profile-headings`): host's own text first (about my home, sleeping arrangement, local area and the home's additional information; two to a row when all are short, otherwise full width), House rules as plain text under its heading (a third grey box next to the lists looked odd), Hosting preferences and My home side by side on desktop, as compact grey fact boxes like the About details box (title bar, dotted rows, 13px), question on the left and answer on the right, every field with an icon per row: Yes with a tick, No greyed with a cross, a grey "Ask me" with a question mark for unanswered questions. The essentials line under the title is not done yet. Shown the same for people who can't host.
- [ ] **References, backend:** add `hosting_city` to `Reference` (join `HostRequest` in `ListReferences`, no lazy loading). Exposes stay cities publicly, so confirm with Aapeli first.
- [ ] **References, frontend:** type label pills, "Mika stayed with Sophie in Lyon" sentences, latest 3 then "Show all N references".
- [x] **Travel card** (`nabramow/profile-headings`): smaller map (240px beside the lists on desktop, full width on phones), "Lived in" and "Travelled to (N)" with coloured dots, "Travelled to" clamped to 2 lines with "Show all N" only when it's cut off.

## 4. Edit one section at a time

Today you edit your whole profile on one page with "about" and "home" tabs. Instead, each section of your own profile gets its own Edit button that opens only that section's fields, and saves only them.

- [ ] **Edit "Who is X?":** bio, free time, additional information.
- [ ] **Edit details:** languages, grew up in, occupation, education.
- [ ] **Edit "Staying with X":** about my home, sleeping arrangement, local area, house rules.
- [ ] **Edit Hosting preferences and My home** answers.
- [ ] **Edit travel:** regions lived in and travelled to.
- [ ] **Retire the full edit page,** or keep it as a fallback, once every section can be edited on its own.

## 5. One-page profile (behind a GrowthBook flag)

- [ ] **One page, no tabs:** sections stacked with stable ids. Old tab URLs (`/user/:username/home`, `/references`) scroll to `#home` / `#references` instead of 404ing.
- [ ] **Desktop layout:** sticky left panel (~330px) and content column (max 700px).
- [ ] **Mobile sticky bottom action bar:** hosting/meetup status on the left, Message and Request to stay on the right.
- [ ] **Message compose in the left panel** on desktop, and as a bottom sheet on mobile.
- [ ] **Remove the flag** once it's been live for everyone.

## Related, outside the profile

- [ ] **"My connections" in the avatar menu**, after Profile, with the pending friend request count badge (`useNotifications()`). Can ship any time.

## Later

- [ ] "My Home" photos, up to 3 (#10091)
- [ ] Request to stay in the left panel, like Message
- [ ] Active public trips on the profile
