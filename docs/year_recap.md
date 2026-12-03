# Year recap ("Postcards")

A year in review for members: shareable postcard slides with their stays, people, events, stamps and a couch personality. Tracks [#10038](https://github.com/Couchers-org/couchers/issues/10038). Concept and mockups: [Postcards from 2026](https://claude.ai/artifact/CgbhdFtsNNKGKjRPGUfdGc).

## Slides

A slide is skipped when there's nothing to show on it, and lines with a zero are hidden within a slide. Every postcard can be shared as an image of itself.

**Shown to everyone**
- Hello: name, home city, member since.
- Your couch personality: Fresh Couch or Planning Era with no activity.
- Together in 2026: community-wide stats.
- Thank you: thanks for being part of Couchers.org, with the couch confetti from the 100k celebration.
- Join me (last): an invite for friends with one fact about the member's year. Sharing it includes the member's invite link (an existing one, or a new one), so friends who join count for Bridge Builder.

**Shown only with data**
- The world came to you: hosted at least 1 guest.
- Your route: at least 1 stay as a surfer. The distance only shows with 2 or more stays.
- Footsteps: a Trailblazer city, 5 or more members in 2 or more of their cities, or travellers their hosts hosted afterwards. Only the lines that apply are shown.
- In their words: at least 1 positive word matched in references.
- Your people: a new friend, friends' countries or languages met.
- Community: an event attended or organised, a community joined, or a discussion taken part in.
- Stamps: at least 1 stamp earned.

**Members who fell off** (at least one stay before this year, none this year) get a look back instead of this year's data postcards, in this order:
- Hello.
- Your Couchers story so far: all-time guests, nights hosted, stays and countries visited.
- Remember when…: their most recent stay, as month, city and country, plus the guest's home country if they hosted. It never names the other member.
- In their words, all time: positive words from every reference they've received (only if any match).
- What you've missed: members who joined within 25 km of their home since their last stay, and requests to hosts within 25 km this year (only if either is above zero).
- Your couch personality: always Couch Legend or Comeback Era (see below).
- Together, Thank you.
- Ready for round two?: an action card, not for sharing, with links to turn hosting back on, find a couch and find events.
- Join me: the fact is their all-time hosting or stays.

The tone celebrates what they did and gently invites them back. It never shows "0 this year".

## Personalities

Each member gets exactly one: the one they stand out at most.

- **Scores.** Each personality has a bar, and a member's score is how far past it they are (1.0 means they just made it):
  - Hotels Could Never: guests ÷ 3
  - Professional Sofa Tester: stays as a surfer ÷ 3
  - Karma Farmer: the smaller of guests and stays as a surfer, ÷ 3, × 1.5, since doing both is the special thing
  - Cultural Exchange Program: guest countries ÷ 5
  - Accidental Roommate: longest stay ÷ 7 nights
  - Chaos Traveller (3+ stays as a surfer): share requested the day before or on the day ÷ half
  - Spreadsheet Traveller (3+ stays as a surfer): share requested 30+ days ahead ÷ half
  - Main Character: events organised
  - Comment Section Celebrity: discussions ÷ 5
  - Group Chat Admin: the bigger of events attended ÷ 3 and new friends ÷ 5
  - 3am Philosopher (20+ messages): share sent between midnight and 5am ÷ a quarter
- **Highest score wins.** For example, 3 guests and 12 stays as a surfer makes a Professional Sofa Tester (4.0), not a Karma Farmer (1.5).
- **Close calls are random.** Any personality scoring at least 75% of the best score can be picked. The choice is seeded by the member, so the same member always gets the same one, but similar members can get different ones.
- **The bars are guesses until checked against production data.** Aim for each bar to sit around the top 25% of members who did that thing at all, so "just made it" means "more than most" and every personality is about equally easy to get. See step 3 of the release plan.
- **Members who fell off** skip the scores. They get **Couch Legend** if they've hosted 30 or more travellers in total, otherwise **Comeback Era**. A member only ever gets one.
- **When nothing reaches 1.0:** members with some stays get Hotels Could Never or Professional Sofa Tester, whichever they did more of (hosting wins a tie). Then Fresh Couch if they joined this year, and Planning Era for everyone else.

## Decisions

### Product

- **Name.** Not "Wrapped", which Spotify uses as a brand. Working name: "Postcards from <year>".
- **Feature flag.** `couchers_year_recap_enabled`, off by default. When it's off for a member, the backend returns `UNAVAILABLE` and the web hides every entry point. It's turned on for volunteers first (using the `is_volunteer` targeting attribute), then for everyone. See the release plan.
- **Which dates.** 1 January 2026 to an end date, `YEAR_RECAP_END_DATE` in `constants.py`, currently 5 December 2026. Everyone's recap covers the same dates, so a shared card stays accurate.
  - **Stays** count for the whole year, including ones planned after the end date that were already accepted or confirmed when the recap was worked out. That way late-December trips still count.
  - **Everything else** (events, messages, friends, references, communities, new members) stops at the end date.
- **Privacy.** Share images only show the member's own numbers. Hosts, guests and friends are never named. Locations are cities, rounded to about 10 km. Counts of other members (Footsteps) are only shown when they're 5 or more.
- **Entry points.** A dashboard card on web and in the app, an item in the profile menu, and the launch notification. All of them link to `/recap`.
- **Launch announcement.** Both parts are sent by hand; nothing goes out automatically.
  - **Push notification** (`general:year_recap`): an admin calls `Editor.SendYearRecapNotification`, which notifies every member. It refuses unless the flag is on for everyone, so it can't go out while only volunteers can see the recap. To test it, send it with `volunteers_only`, which only notifies active volunteers and works while the flag is on just for them. It's push only by default, but members who turned on email for it in their notification settings get an email too.
  - **Members who fell off** get different wording: "Remember your Couchers adventures from {last stay year}?", worked out per member when the notification is sent.
  - **Email to everyone:** comms sends it through the newsletter (listmonk), so newsletter opt-outs are respected.
- **Sharing.** Images are made on the device. The mobile app shares them through a new `shareImage` capability (using `expo-sharing`, already installed). Phone browsers use the Web Share API; desktop gets a download.

### Backend

- **One endpoint.** `Account.GetYearRecap` returns everything as one `YearRecap` message. It's in the Account service so no new service needs wiring up.
- **Worked out once per member.** There's no job that goes through every member. A member's recap is worked out the first time they open it and saved in `year_recap_snapshots`. If that happens after the end date, the saved recap is final and is never worked out again. Before the end date (only while testing), it's worked out again after a day. Each saved recap records `YEAR_RECAP_VERSION` (in `constants.py`); bumping it makes everyone's recap get worked out again, for when a fix changes the calculation. This is also why Footsteps can run on request instead of in a background job.
- **What counts as a stay.** A host request that's accepted or confirmed and visible to the member. Other members who are deleted, banned or blocked are left out.
- **Distance.** Straight-line distance between consecutive stays in date order. Home isn't included.
- **Countries.** Worked out from the time zone a point is in, using the time zone areas we already have and tzdata's `zone.tab`. No new dataset or ops step.
  - Kosovo has no time zone of its own (it's inside `Europe/Belgrade`, which maps to Serbia). Points in that zone are checked against Kosovo's outline (`resources/kosovo.geojson`, from Natural Earth, public domain).
  - Guests' and friends' countries come from their current home location, not where they lived at the time.
  - Bouvet Island and Heard & McDonald Islands have no time zone. Both are uninhabited.
- **Footsteps.** Stays within 25 km count as the same city.
  - *Trailblazer:* no other member's stay this year started earlier in that city.
  - *Members in your cities:* other members who stayed in 2 or more of the member's cities. Shown as 0 if fewer than 5.
  - *Your hosts went on to host:* stays the member's hosts hosted after them this year.
- **"In their words."** Up to 5 positive words or phrases, matched in references the member received this year, from an English list (`resources/reference_words/en.json`). References in other languages only match if they use those English words. Translators can add a list for their language later.
- **Communities joined.** Counted from the `community.joined` event log and still a member. The log starts on 6 Feb 2026, so joins before then aren't counted for 2026. Automatic joins on signup or moving aren't counted, since they weren't the member's choice.
- **Speedy Replier and Ghost Buster.** Use the response-time data we keep for profiles (`user_response_rates`), which covers all time, not just this year.
- **Pet Committee.** Uses whether the member has pets today.
- **Stamps and personality.** Worked out on the backend so the rules live in one place. Each stamp's rule is in its comment on `YearRecapStamp` in `account.proto`, and each personality's score in its comment on `YearRecapPersonality`. Both are worked out in `couchers/helpers/year_recap.py`.

## Release plan

1. **Merge and deploy with the flag off.** This runs migrations `0216` and `0217`. Members see nothing.
2. **Check time zones on production.** If small countries' zones are merged, those countries are counted as their neighbour (for example Liechtenstein as Switzerland). This query should give about 400 or more zones, and `true` twice:
   ```sql
   SELECT count(DISTINCT tzid), bool_or(tzid = 'Europe/Vaduz'), bool_or(tzid = 'Europe/Luxembourg') FROM timezone_areas;
   ```
3. **Check the personality bars against production data** (read-only). For each score's input (guests, stays as a surfer, events attended and organised, new friends, discussions, share of messages after midnight), look at how many members did it at all and the 75th percentile among them, then set each bar near that. Also check how many members end up on each personality, so no one personality dominates.
4. **Turn it on for volunteers.** In GrowthBook, keep `couchers_year_recap_enabled` off by default and add a rule forcing it on where `is_volunteer` is `true`. Only active volunteers see the entry points and can open `/recap`.
5. **Volunteers test on production** with their real data. If a fix changes the calculation, bump `YEAR_RECAP_VERSION` in the same deploy, or volunteers keep seeing their old saved recap.
   - To test the notification, an admin sends it with `volunteers_only` set. Only active volunteers get it.
6. **Confirm the end date.** `YEAR_RECAP_END_DATE` must have passed before launch, so everyone's recap is final.
7. **Launch: turn the flag on for everyone** (set the default to on).
8. **An admin sends the push notification** (`Editor.SendYearRecapNotification`). Send it once: sending it again notifies everyone again.
9. **Comms sends the newsletter email.**
