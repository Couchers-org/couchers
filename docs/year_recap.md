# Year recap ("Postcards")

A once-a-year recap of a member's year on Couchers, shown as postcards on the web. Tracks [#10038](https://github.com/Couchers-org/couchers/issues/10038).

Recaps are worked out outside this repository and saved with `Editor.SaveYearRecaps`. This repository stores them in `year_recap_snapshots`, serves them with `Recap.GetYearRecap` (behind the `couchers_year_recap_enabled` flag), notifies members with `Editor.SendYearRecapNotification`, and shows them on the web. Members without a saved recap don't see it. Places on the GrowthBook list `couchers_year_recap_excluded_places` are left out when a recap is served.
