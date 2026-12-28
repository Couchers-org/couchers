# Search Results UX Improvements

Todos for improving the map search results page, in the order we plan to build them. Each item is meant to be one small PR. Tick items off as they merge.

Mockup: https://claude.ai/artifact/K7sXNsMyewXPQzPFyHvYPZ

- [Map view with results sheet](https://claude.ai/artifact/K7sXNsMyewXPQzPFyHvYPZ#artboard-OptionA)
- [List view](https://claude.ai/artifact/K7sXNsMyewXPQzPFyHvYPZ#artboard-OptionAList)
- [Filters sheet with keyword search](https://claude.ai/artifact/K7sXNsMyewXPQzPFyHvYPZ#artboard-Filters)
- [Results line states and paging](https://claude.ai/artifact/K7sXNsMyewXPQzPFyHvYPZ#artboard-States)
- [Compact result card](https://claude.ai/artifact/K7sXNsMyewXPQzPFyHvYPZ#artboard-Card)

## The problems we're solving

- **Members think there are fewer people than there are.** The results line counts only what the current filters show, and location searches quietly hide "can't host" people, so an area with 1,450 members can look like it has 250.
- **It isn't clear when filters are on**, or how to turn them off.
- **On mobile you only see half a result card** on load, under a big map.
- **The search bar is crowded:** a By location / By keyword toggle, the input and the filter button share one small pill.

## 1. Show how many members there really are

- [x] **Count everyone in the area, and stop hiding empty profiles by default** (`nabramow/adjust-search-screen`). Uses the backend's new `total_unfiltered_items` for the area total; when it's 0 (keyword searches, or bfc off) the area line is left out. Removes the Beta tag. Location searches no longer hide empty profiles; "can't host" stays hidden by default, set through the Hosting status filter (we decided against a Hosts | Meetups | All switch).
- [x] **Clearer results line** (`nabramow/adjust-search-screen`). Replaces "1–100 of N people" with a bold line and a grey line under it: "250 hosts in Berlin" / "of 1,450 members in this area" (members when the hosting filter isn't hosts-only, "…in this area" when no place was searched, no grey area line when filters hide nobody). Keyword searches: "12 members match "climbing"". Nothing matches: "No hosts match your filters" / "5,090 members are in Berlin". Without an area total (keyword searches, or bfc off) the grey line shows "Results 1–100" instead, so the line looks the same with and without bfc.

## 2. Make active filters obvious

- [x] **Count badge on the filter button** (`nabramow/adjust-search-screen`) whenever filters are on, using the shared teal `NotificationBadge`. Replaces the tinted icon and the separate × "Clear filters" button; clearing is in the filters sheet.
- [x] **"2 filters" in the results line** (`nabramow/adjust-search-screen`), with the filter icon, on the grey line; tapping it opens the filters sheet. Removes the "By default, "can't host" profiles are hidden" box and its "Show all profiles" button.

## 3. Simpler search bar

- [x] **Move keyword search into the filters sheet** (`nabramow/search-results-improvements-2`); the search bar becomes location only. The keyword is a filter like the others: it narrows the area, counts towards the badge and is applied with Apply. The results line reads as without it ("2 hosts in Berlin"), with "matching "andy"" on the grey line so typos show.
- [ ] **Plain × inside the search field** to clear it (no circle), only shown when there's text.
- [x] **Filters as a bottom sheet on mobile** (`nabramow/search-results-improvements-2`), sliding up from the bottom with a drag handle, the "Filters" heading and a close button, and Clear filters / Apply fixed at the bottom. Same `SwipeableDrawer` pattern as `OfferToHostDialog`; desktop keeps the dialog.
- [ ] **Research: a cheap match count for the filters sheet**, so the apply button can say "Show 42 members" before applying (the mockup's target design). A first version counted with the full user search after every filter change and was taken out; for now the search only runs on Apply. Questions to answer:
  - What a count costs today: `_user_search_inner` in `servicers/search.py` ranks every match and counts them with a window `count()`, then loads up to 100 profiles. Is a plain `COUNT(*)` with the same filters much cheaper, and do the filters use indexes?
  - Whether bfc can count without ranking a page, since it already returns `total` and `unfiltered_total`.
  - The API shape: a `count_only` flag on `UserSearchReq`, `page_size: 0`, or a separate count RPC.
  - Whether a rough count ("about 40") is good enough if an exact one is costly.
- [ ] **Research: pins for everyone in the area, and the 100-result page limit.** The map's pins come from the current page of results (`MapView.tsx` builds them from the same `users` as the cards), so an area with 1,450 members shows at most 100 pins, and paging changes which ones. The 100 is our own cap (`MAX_PAGINATION_LENGTH` in `servicers/search.py`), not bfc's. Questions to answer:
  - Look closely at the switch between zoomed out and searching. Zoomed out with no search, `MapView.tsx` shows everyone from `/geojson/users`, clustered. Search a place, zoom in past level 8 or turn on a filter, and it swaps to the current page's 100 pins, so clusters that added up to 1,450 drop to 100. Zooming back out swaps back. How do we keep the pin count steady across that switch?
  - Can bfc return just IDs and coordinates for every match in the area, so the map shows them all while the list keeps a page of full cards? Each card costs a profile lookup, so raising the page size alone makes responses heavier.
  - Otherwise, should bfc searches get a higher cap than the fallback search?
  - bfc can send back a different page size than we asked for, but `UserSearchV2Res` doesn't pass it on, and `useUserSearch.ts` hardcodes 100 for the "Results 1–100" text. Add the page size to the response either way.

## 4. Compact result card

- [x] **Shorter card (about 188px instead of 220px)** (`nabramow/map-card-improvements`) so more fit on screen: 40px avatar, 12px padding, name and verification badge, "34 · Woman · Kreuzberg", hosting/meetup/references on one row (couch and pin icons, teal when they can host or want to meet, grey otherwise; a quote icon for references, or 🐣 when there are none), about text clamped to 3 lines on mobile, matching the incomplete-profile poem, and 5 on desktop, where cards share a shorter height.
- [x] **One activity line** (`nabramow/map-card-improvements`) at the bottom: "Active 2d ago · Usually replies" (short relative time), combining today's separate Active and Response rate lines. Uses the response-rate bucket, not reply times; "Response rate: Not sure yet" while there isn't enough data, as on the profile.
- [ ] **Tapping a card opens the profile; selecting happens from the map.** Today tapping a card outlines it, lights its pin and moves the map, and only the name, avatar or icon open the profile. Why change: one job per tap, the way people expect map search to work. On a phone there's no longer a way to go from a card to its pin; the card already shows the person's area. Instead:
  - Tapping a card opens the profile sheet (a new tab on desktop), and the "open in new tab" icon goes.
  - Tapping a pin lights it up and scrolls the list to that card, outlined.
  - On desktop, hovering a card lights up its pin without moving the map.
- [ ] **Loading skeleton instead of the spinner:** a grey bar for the results line and two placeholder cards shaped like the compact card, in place of the centred spinner in `MapSearchResultsList.tsx`.

## 5. Mobile results sheet

- [ ] **Results sheet over the map** with a drag handle, starting low so about 1.5–2 cards show under the map, as today the map stays visible by default.
- [x] **Map | list icon toggle** (`nabramow/search-results-improvements-2`) next to the results line, replacing the expand/collapse arrow. In list view the results line and toggle stay pinned under the search bar. Desktop's Map & List / List toggle now uses the same icons.
- [ ] **Only search bar, filter button and "Search this area" over the map**, nothing else stacked there.
- [ ] **Float the search bar over the map on mobile**, like desktop, instead of the full-width bar above it: more map on a phone, and no shadow needed to separate bar and map. The list view keeps a fixed bar, as there's no map behind it. Needs: map controls and pins near the top nudged clear of the pill, and room for the status bar in the app's WebView.

## 6. Paging

- [x] **Inline Previous / Next at the end of the list** (`nabramow/map-card-improvements`) ("‹ 1–100 of 250 ›") instead of the sticky bar at the bottom of the screen. Hidden when there's only one page. On mobile the list also gets 60% of the height (was 45%), so the second card starts above the fold.

## Later

- [ ] Desktop layout pass, using the same results line, badge and card
- [ ] **Log `search.results_rendered` from a `useEffectEvent`** in `SearchPage.tsx`. Why: the effect lists 19 dependencies only because the log reads them; with an Effect Event (React 19.2+, the pattern React's docs use for analytics) it only depends on the results, loading state, search ID and page, and stops re-running on unrelated changes like map moves.
- [ ] **Keep the search state in the URL** (place, area, filters, page). Why: so a search can be shared as a link, survives a refresh, and the back button returns to it. `pages/search.tsx` already reads some of it on load (see the TODO in `mapSearchContext.tsx`).
