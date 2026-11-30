---
status: done
kind: UI / UX + architectural (a new read route)
mode: auto
---

# Closet Week page, read only (#562)

Story S18 of epic #539, shipped as one PR. Parent plan:
`2026-11-20-closet-picker-week-design.md`. The engine it reads is #557
(`2026-11-29-closet-week-engine-design.md`, migration `0034`), and the queue fields
come from #558 (migration `0035`). The funnel and the per-piece answers are #552 and #553
(`2026-11-29-closet-today-feedback-funnel-design.md`). Next come #563 (editing and
full redo) and #564 (what-if). This doc keeps #562 to its own scope and says where
those two plug in. Line numbers are from `main` at `0d741ff5`. The repo is public, so
no real garment names appear in this doc, the tests or the fixtures.

## Problem

There is no way to see the week. The engine (#557) can store a plan per day with a
state (projected, pinned, worn), and the queue (#558) marks the rows still waiting
for the model. But the only screen is Today, and it shows one day. The owner wants
three things on a Sunday: the seven days at a glance, the pieces the week needs (for
laundry and bags), and an honest account of what the picks rest on: rule picks or the
model, photos or text, forecast or normals.

The one week route that exists, `POST /api/closet/week/plan`, is a **write**.
`make_week` (`closet_today_routes.py:1324`) plans every unpinned, unworn day again with
rule picks (`use_model=False`) and stores the result. If the page called it on open,
every visit would replace the model-ranked plans with template picks and put them back
in the queue. A read-only page needs a way to read the week that writes nothing.

## Scope

**In**

- `GET /api/closet/week?day=YYYY-MM-DD`. It reads the week that contains `day` (today
  if `day` is left out) from the stored effective rows, the overrides and the cached
  forecast. It plans nothing, stores nothing and makes no model call.
- A new admin page at `/admin/closet/week`, called Week in the Closet area. It is a
  ledger of seven day rows, and a row opens in place. This is direction A, in its
  "#562 read" story mode.
- Each row shows the occasion and bike, where they come from (your usual week, or
  changed for this day), the forecast or normals, the outfit as a swatch strip and
  names, the state word, and the notes: repeats, relaxed rules, being out of date, and
  the queue (waiting or failed).
- Opening a row shows the outfit's rows without edit buttons, the weather, and "How
  these were picked" (the funnel table and how the day was ranked). Today's row also
  gets **Wore this**.
- This week's pieces: every garment the week still needs, listed under the first day
  it is needed.
- The footnote: rule picks or the model, the count of pieces ranked from text for lack
  of a photo, the days planned from normals, the days waiting with the queue's next run,
  and "Days follow America/Denver."
- A Tomorrow button that opens tomorrow's row in one tap, using the owner's day from the
  server. On a Saturday it loads the next week.
- Empty states: a day with no plan, and a week with no plans at all.
- Copy in `content/adminCopy.js`. Browser tests at phone width, with the keyboard and
  axe.

**Out**

- Editing in any form: occasion and bike overrides, pin and unpin, Swap, the four
  answers, Redo this day, Redo the week, and Plan my week. These are #563. The
  "Not planned yet" row and the empty week leave a slot for #563's buttons.
- What-if (#564).
- Re-planning on a forecast change, the "the forecast only reaches the early hours"
  line, and the pin drift note (#561). The page shows the `forecast` flag as
  `read_weather` sets it today.
- The weekly baseline job and a `plan_day` setting (#560). The week starts on Sunday,
  set in one backend constant that #560 replaces with the profile setting.
- Undo for Wore this. No undo API exists (CHOSEN.md).
- Past weeks, and any laundry state.

## Solution

```mermaid
flowchart TD
  open[Open /admin/closet/week?day=] --> get["GET /api/closet/week?day="]
  get --> span["week_span(day): Sunday to Saturday holding day<br/>owner's today from owner_today()"]
  span --> loop{for each of 7 days}
  loop --> eff["effective(profile, override, day)<br/>one SELECT of closet_day_overrides"]
  eff --> row["session.get(OutfitPlan, (day, occasion, bike))"]
  row -->|no row| none["state null, plan null"]
  row -->|row| read["read_row: state, body, notes,<br/>queue (projected rows only),<br/>stale (inactive or turned down)"]
  loop --> wx["read_weather(hours for the week, day)<br/>one SELECT of weather_hours"]
  none --> out[WeekReadOut: today, start, days]
  read --> out
  wx --> out
  out --> page[Ledger: 7 rows, pieces, footnote]
  page -->|Tomorrow| t{tomorrow in this week?}
  t -->|yes| openrow[Open its row, focus its button]
  t -->|no, Saturday| next["GET /week?day=tomorrow"]
  page -->|today's row: Wore this| wore[POST /api/closet/wore] --> get
```

The route is a pure read. Each day's occasion and bike come from `effective()` (the
only way to pick a day's row, per the 2026-11-29 learning). The row comes from
`outfit_plans` under that key. Its queue fields follow the rule `answer()` already uses
for Today: a pinned or worn row reads as not queued (`closet_today_routes.py:1061-1091`).
Its staleness is checked with the same two helpers `GET /today` uses
(`names_inactive`, `names_turned_down`, `:1010`, `:1028`), but the result is only
reported, never acted on. The weather is one `hours_for_day(session, start, last)`
query (`weather.py:190`) split by day through `closet.read_weather` (`closet.py:165`).

### Response

```text
GET /api/closet/week?day=2026-12-02
200 {
  "today": "2026-12-02",          # owner_today(), America/Denver
  "start": "2026-11-29",          # the Sunday of day's week
  "days": [                       # always 7, start .. start+6
    {
      "day": "2026-11-29",
      "occasion": "weekend", "bike": false,
      "override": null | {"occasion": "date"|null, "bike": true|null},
      "state": "projected" | "pinned" | "worn" | null,   # null: no stored row
      "plan": {...stored body...} | null,                # make_plan's shape, untouched
      "notes": ["Repeats the top from Monday"],          # body.notes or []
      "queue_state": "none" | "waiting" | "running" | "failed" | null,
      "queue_note": "..." | null,
      "stale": null | "inactive" | "turned_down",
      "weather": {...the _weather_out shape...}          # the cached forecast now, or normals
    }, ...
  ]
}
422 when day is more than 7 days back or more than 14 ahead of the owner's today.
401 signed out (the admin dependency, like every closet route).
```

The fields `day`, `occasion`, `bike`, `override`, `state`, `plan` and `notes` repeat
`DayOut` and `WeekDayOut`, so #563 can build on one shape. The route lives in
`closet_today_routes.py` beside `POST /week/plan`, with its models next to `WeekOut`
(`:265-276`).

## Architecture decision

**Question:** how does a read-only page get the week without writing?

| Option | What it is | For | Against |
|---|---|---|---|
| **A. `GET /api/closet/week` (chosen)** | A new route that reads the stored effective rows, the overrides and the cached weather. It plans nothing. | Safe (RFC 9110 §9.2.1). Opening the page cannot change a plan. One round trip on a free-tier API that may be asleep. The server owns the timezone, the week span and the staleness and queue rules. #563 re-reads with it after each edit. | A second reader of `outfit_plans` that must follow the store and queue rules (the 2026-11-29 lesson). A stale row is shown labelled, where Today would plan it again without a word. |
| B. `POST /week/plan` on open | Call the engine every time the page opens. | No new route. | It writes. `make_week` plans every projected day again with rule picks (`:1404-1432`), replacing the model-ranked bodies and putting them back in the queue. It holds `job_lock`, so it answers 409 while the nightly job runs. The picks the owner saw yesterday move with every visit. Rejected. |
| C. A dry-run flag on `POST /week/plan` | Run `make_week` without `store()`. | Reuses the engine. | It shows freshly computed picks, not the stored ones, so the page would show a plan that exists nowhere. It costs seven `make_plan` runs per open. A POST for a read. Rejected. |
| D. `GET /days` plus a new raw `GET /plans?from&to` | The client joins the overrides and the rows. | Two small, general routes. | The staleness rule, the "pinned and worn are not queued" rule and the timezone would move into the client, which would drift from `answer()`. Two round trips on a cold API. Rejected, but it is the nearest alternative. |
| E. `GET /today` per day | Use the existing day read. | Already exists. | It serves only today (no `day` parameter), and it **plans and stores** when there is no row or the row is stale (`:1093-1166`). Rejected. |

**Chosen: A.** What it gives up:

- **A labelled stale plan.** When a planned piece has since been packed, or turned
  down for that day, the page labels the plan "Out of date" and leaves it as it is. It
  does not plan the day again. Today still plans its own day when opened, and the next
  week plan (#560's baseline, or #563's Redo) fixes the rest.
- **A second place that knows the queue rule.** The rule moves into one helper,
  `read_row(session, row, day, occasion)`. `answer()` calls it too, so the two readers
  cannot drift.
- **The weather is read on every open.** That costs one indexed query over at most
  seven days of `weather_hours`.
- **`?day=` in place of the brief's `?start=&days=`.** The page never needs a partial
  week. With `day`, the client never computes a week start, so when #560 adds
  `plan_day` only the server changes. If #563 needs a range, it can add
  `start`/`days` beside `day` without breaking anything.

**Sources:** `backend/CLAUDE.md` (Closet → Week plans, Planning queue, Funnel, Piece
feedback); `closet_today_routes.py` `make_week` `:1324`, `plan_week` `:1673`,
`get_today` `:1093`, `answer` `:1061`, `store` `:922`; `docs/learnings.md` 2026-11-29
"Plan state lives on the plan row, and effective() picks the day's row" and "A new row
state must be checked against every old writer of the row"; RFC 9110 §9.2.1 Safe
methods, <https://www.rfc-editor.org/rfc/rfc9110#section-9.2.1>.

## Decisions

- **The week runs from Sunday to Saturday and holds the day asked for (my call).** The
  mockup shows Sunday to Saturday, past days included ("Midweek" has three worn days).
  The baseline (#560) plans "seven days from the planning day", which defaults to
  Sunday. `WEEK_START = 6` (Python's Sunday) is one backend constant. #560 swaps it for
  `profile.plan_day`. The client never computes a week start.
- **The server says what today is (my call).** The response carries `today` from
  `owner_today()` (America/Denver). The client uses it alone to mark Today and
  Tomorrow, to choose past or future words, and to offer Wore this. It never uses the
  browser's clock. That meets #425's timezone criterion even when the phone is set to
  another zone. Day labels format the ISO date in UTC (`WEEKDAY_LONG_DAY`, per
  `formatDate.js`), so they never shift.
- **The window is 7 days back to 14 ahead (my call).** The current week (up to six
  days back on a Saturday) and next week (for Tomorrow on a Saturday) both fit. 14
  matches `OVERRIDE_DAYS_AHEAD`, the farthest day #563 can edit. Past weeks are out of
  scope. Anything outside the window is a 422.
- **A day with no row reads "Not planned yet" (my call).** The row still shows the
  occasion, where it comes from, and the weather (the cached forecast or normals),
  because those are known without a plan. Today's row adds a link, "Plan it on Today":
  Today plans its own day when opened, which is an existing write and not a new one.
  Other days say "The weekly plan fills it." with no button. The row has an empty
  `actions` slot where #563 puts "Plan this day" (`POST /week/plan {start: day, days: 1}`,
  per CHOSEN.md).
- **The page reports a stale plan and plans nothing (my call).** `stale` is
  `inactive` (a piece has since been deleted, packed or sold) or `turned_down` (a piece
  turned down for that day and occasion, the lock excepted). This is the same test as
  `GET /today`'s. The row says why in one line. A pinned row naming a piece that is no
  longer active shows its pin and the line. It is not unpinned here: `make_week` and
  `GET /today` unpin it on their next write.
- **The queue line is honest about today (my call).** The nightly drain starts from
  **tomorrow** (`backend/CLAUDE.md`: "today's rows are spent"). So a waiting future
  day says "Waiting for the model. It tries again tonight at about 5:17 PM." The time
  comes from `nextRunAt('nightly')` in `lib/nightly.js`, shown in Denver time (CHOSEN.md:
  no new API field). A waiting **today** says "Waiting for the model. Try now is on
  Today." and links there. A failed row says "The model could not rank this after three
  tries." followed by its `queue_note`. The note stores the cause only, and the UI adds
  the prefix (the 2026-11-29 lesson).
- **Wore this is on today's open row only, with no Undo (CHOSEN.md).** It appears when
  today is not worn, has a lead, is not stale and holds no transient piece. It posts the
  existing `POST /api/closet/wore` with `source: "planned"` and the lead's garments
  (`woreGarments`), then reads the week again. It is the view's one primary button.
  This is the only write on the page. It is an existing write, and #425 asks for it to
  be offered for today only.
- **Future-day Not this and Swap leave today's history alone (my call, for #425's
  criterion; built in #563).** The week page never offers the outfit-level Not this on a
  future day, because that writes an `outfits` row dated that day with `not_this`. The
  future-day answer is the per-piece "Not this day": `not_today` with that `day`, per
  CHOSEN.md. It is a `garment_feedback` row scoped to its own date, so it is never a
  wear and never in `declined_today` or `worn_outfits` for today. A Swap on a future
  day records nothing in history. #563 decides how a Swap is stored in the plan body.
- **`OutfitRows` gains `readOnly` and stays one component (my call).** `readOnly` hides
  the Swap and Build-around group (`outfit-row-acts`) and leaves the answers and status
  slots empty. Today is unchanged. #563 turns it off and passes the answers, as Today
  does.
- **The funnel uses `FunnelTable` directly, inside a per-day disclosure (my call).**
  `FunnelPanel` titles itself with an `h2`, but inside a day the heading level is 3. The
  per-day "How these were picked" button wraps `FunnelTable` and `stepsNote`, plus one
  line on how the day was ranked (`outfitReason` / `photosLine`). Nothing new is added to
  `FunnelTable`.
- **Counting "ranked from text" (my call).** It counts the distinct lead pieces, not
  transient, on the **model-ranked** days from today on. A day with `photos == null`
  (ranked from text as a whole) adds all its pieces. A day with `photos` adds the pieces
  whose tile has no `image`. Rule-pick days are not counted, since no photo was read for
  them, and the footnote says "Rule picks, not ranked by the model" for them instead.
- **This week's pieces covers today on, minus worn days (my call).** It is for laundry
  and bags, so past days and worn days are left out. Each piece is listed once, under
  the first day it is needed, with the days it is used (or "once"). Transient pieces are
  left out. A stale day's pieces are kept, because that is still the plan on file. The
  panel is shut by default, with a summary line ("9 pieces · for laundry and bags").
- **A past day that is not worn reads "Not marked worn" (my call).** "Projected" for a
  day already gone would claim a plan is still ahead. A past day with no row reads
  "Nothing recorded".
- **Closet gets a phone subnav (my call).** Six segments (Today, Week, Closet, Add,
  Review, Profile) do not fit in 320px (`adminShellClasses.js:37-42`: four fit beside
  the account button). The new phone `subnav` is Today, Week, Closet, Add, and More
  (Review, Profile), the pattern the Shelf area uses. The desktop list shows all six,
  with Week second.

## Mockup

**Chosen:** `docs/planning/mockups/2026-11-29-closet-week-page/a-ledger.html`,
direction A "Ledger, one day opens in place", in its **"#562 read"** story mode (the
`Story` chips in the mockup bar). Check the Sunday sitting, Midweek and Baseline failed
scenarios at both widths and in both themes. Screenshots: `shots/s-a-light.png`,
`s-a-dark.png`, `s-a-open.png`, `s-a-midweek-read.png`. The mockup's Baseline failed
banner and its Plan my week button belong to #563 and #560, not here.

CHOSEN.md records the pick (auto mode, 2026-11-29) and the binding rulings. The rulings
that bind #562 are: Wore this on today only, with no Undo; the queue's next run from
`lib/nightly.js` (00:17 UTC), with no new API field. The rest bind #563 and #564 and are
carried forward there: what-if takes a low and a high and ignores projected days;
"Not this day" is `not_today` for that date; an answer unpins a pinned day and a Swap
keeps the pin; never-for-occasion re-picks other days only on the next week re-plan;
Redo this day is `POST /week/plan {start: day, days: 1}`.

**Rejected.** CHOSEN.md names the pick but not why B and C lost. The reasons below are
the designer's trade-off lines from `index.html`, measured against this story:

- **B. Day pager** (`b-day-pager.html`): one day on screen, laid out as Today is, with
  a week strip to pick the day. The designer's notes: "closest to Today · one day at a
  time · the week is only swatches on a phone". It fails #562's purpose: the week cannot
  be read at a glance, and This week's pieces would be the only whole-week view.
- **C. Grid and sheets** (`c-grid-sheets.html`): the week as a grid of days by slots,
  with each edit in a sheet. The designer's notes: "repeats visible across the week ·
  every edit is two taps · names are small on a phone". The repeats it shows are already
  notes in A. Its names are too small on a phone, and every edit going through a sheet
  is a cost #563 would carry.
- **A** wins on "whole week readable by scrolling · edits where the day is". The read
  rows of #562 are the same rows #563 adds controls to.

## Screens and states

All copy goes in `adminCopy.closetWeek`. Words below are the defaults. The writing
step may tune them, but not their meaning.

**Page header** (`AdminPageHeader`): the title "This week", and the description
"Sun, Nov 29 to Sat, Dec 5". The right slot holds **Tomorrow** (a plain button), and
**Back to this week** when another week is on screen. There is no Redo or Plan my week
(#563).

**The ledger** is an `<ol>`, one `<li>` per day. Each day's header is an `h2` holding
one disclosure button (`aria-expanded`, `aria-controls`). It shows, on one line on a
desktop and stacked on a phone (the mockup's `day-head` areas `date st / what / look`):

| Part | Content |
|---|---|
| Date | "Wed" + "Dec 2". Today's row adds a "Today" mark and `aria-current="date"`. Tomorrow's adds "Tomorrow". |
| What | "Office, by bike" + "usual week" or "changed for this day". The weather line: "34° to 51°, forecast" or "34° to 51°, December normals: no forecast this far out". It comes from `plan.weather` when there is a plan (what the outfit was picked for), else from the day's `weather`. |
| Look | A swatch strip of the lead (`aria-hidden`) and the names joined by commas. |
| State | The word, with its glyph `aria-hidden`: **Projected** ◇, **Pinned** ◆, **Worn** ✓; for a past day, **Not marked worn** or **Nothing recorded**; with no row, **Not planned yet**. The glyph and the border style repeat the word. They never carry it alone. |

**Notes under a row** (always visible, a list, collapsed when empty):

- Queue: waiting, with the wording above. A failed row shows its cause. A `running`
  row reads "Being planned now…". The page reads it once and does not poll.
- `notes` from the body ("Repeats the top from Monday", "Unpinned: a piece is no longer
  in the closet").
- `relaxedLines(plan)` ("Few tops fit, so formality was widened."). `shortLines` is not
  used: it says "today".
- Stale: "Out of date: a piece in it is no longer in the closet." /
  "Out of date: a piece in it was turned down for this day."

**An open day** (in place, below the notes): the weather strip (low, high, sentence,
hours) as on Today. `OutfitRows readOnly` for the lead. The reason line
(`outfitReason`). The alternatives as `OutfitBoard` names, with no "Wear this instead".
**How these were picked** (a disclosure: the ranked-by line, `FunnelTable`, the steps
note; hidden when the body has no `funnel`). On today only, **Wore this** (primary).
Once worn, the row reads "Worn ✓" and Wore this goes away. A worn day shows
`worn_garments` when the body has them, else the lead.

**Not planned yet:** the row shows the date, the occasion and the weather, and "Not
planned yet." Opened, it says "The weekly plan fills it." On today it says "Plan it on
Today", linking to `/admin/closet/today`. It has an empty actions slot for #563.

**This week's pieces** (a `section` under the ledger, a disclosure shut by default):
"This week's pieces · 9 pieces · for laundry and bags". Opened, one `h3` per first day
("First needed today", "First needed Tuesday"), each piece with its swatch, its name and
"once" or "Tue, Thu". With nothing to list: "Nothing planned from today on."

**Footnote** (the page's honesty lines, quiet text):

1. "Rule picks, not ranked by the model" / "Ranked by the model" / "3 days ranked by
   the model, 4 rule picks" · "1 day pinned" · "2 days worn".
2. "2 pieces ranked from text for lack of a photo." / "Every model-ranked piece was
   ranked from its photo." (Left out when no day was ranked by the model.)
3. "Friday and Saturday planned from December normals, not a forecast." / "Every day is
   planned from a forecast."
4. "Thursday waiting for the model. The queue next runs tonight at about 5:17 PM."
   (only when a future day is waiting).
5. "Days follow America/Denver."

**Tomorrow:** when tomorrow is in the shown week, it opens tomorrow's row, scrolls it
into view and moves focus to its button. When today is the last day shown (Saturday),
it loads `?day=<tomorrow>` (next week), then opens and focuses that row. The URL keeps
`?day=` (`useSearchParams`), so a reload or a shared link opens on the same day. With
no `day`, the page opens on today's week with today's row open.

**Empty week:** all seven rows have `state: null`. The ledger is replaced by
`EmptyState`: "This week is not planned yet." / "The weekly plan runs on Saturday night.
Today plans each day when you open it." / the link "Open Today". #563 adds Plan my week
here. An empty closet looks the same, because `make_week` stores no row without a lead.

**Loading and errors:** `LoadState` with the shared words. After 3 s on a cold API, the
waking line (`SLOW_LOAD_AFTER_S`). A failed Wore this goes to the page's `role="alert"`
line and leaves the row as it was. A 422 (a `?day=` out of range) goes back to today's
week with a quiet line.

## Responsive, theme and accessibility

- **Widths:** 320, 390, 1280 and 1440, the admin suite's four. At 700px and below
  (container query, as in the mockup) the day header stacks: `date st / what / look`.
  The names wrap and never truncate. The funnel table sits in its existing horizontal
  scroll wrapper. No sideways page scroll at 320. Phone tap targets are 44px (day
  buttons, Tomorrow, the disclosures, Wore this).
- **Theme:** tokens only (`closetClasses.js`, Tailwind utilities). Swatches use
  `primary_hex` or `--gc-<family>`, the one allowed raw colour (frontend/CLAUDE.md).
  State word text is `--text-2` and never `--accent` (the Status mark rule in the
  design system). Measure any new text colour in its role (the 2026-11-20 lesson).
  Checked in dark and light.
- **Keyboard:** Tab reaches Tomorrow, then each day button in date order. Enter or
  Space opens and closes a day. Focus stays on the button. Tomorrow moves focus to
  tomorrow's button. The focus ring paints on every control (`unringed` check).
- **Screen reader:** the day button's name is the date, the occasion, the state word and
  the names (the swatch strip and glyphs are `aria-hidden`). Today's item carries
  `aria-current="date"`. The disclosures follow the APG disclosure pattern
  (`aria-expanded`, `aria-controls`). Wore this's result is announced through one
  always-mounted `role="status"` region.
- **One `h1`** (from `AdminPageHeader`), an `h2` per day, and `h3` inside a day and in
  the pieces panel. One primary button per view: Wore this, shown only on today's open
  row.

## Sources

- Issues #562, #563, #564, #425 (folded into #562), #560, #561; epic #539.
- `docs/planning/mockups/2026-11-29-closet-week-page/` (gitignored): `a-ledger.html`
  (`#562 read`), `b-day-pager.html`, `c-grid-sheets.html`, `index.html`,
  `CHOSEN.md`, `shots/`.
- `docs/planning/2026-11-20-closet-picker-week-design.md` (forecast horizon, baseline
  schedule, S18 row), `2026-11-29-closet-week-engine-design.md`,
  `2026-11-29-closet-today-feedback-funnel-design.md` (task and doc pattern).
- `backend/CLAUDE.md`: Closet → Piece feedback, Funnel, Week plans, Planning queue.
- `backend/closet_today_routes.py`: `owner_today` `:208`, `WeekIn`/`WeekDayOut`/`WeekOut`
  `:260-276`, `effective` `:564`, `_weather_out` `:614`, `make_plan` `:785`, `store`
  `:922`, `names_inactive` `:1010`, `names_turned_down` `:1028`, `answer` `:1061`,
  `get_today` `:1093`, `make_week` `:1324`, `plan_week` `:1673`, `_check_override_day`
  `:1877`, `list_days` `:1883`. `backend/closet_schemas.py` `TodayOut` `:276`.
  `backend/weather.py` `hours_for_day` `:190`. `backend/closet.py` `read_weather` `:165`.
- `frontend/src/pages/AdminClosetToday.jsx`, `components/OutfitRows.jsx`,
  `OutfitBoard.jsx`, `FunnelTable.jsx` (`FunnelPanel` titles with `h2`), `NeverRules.jsx`,
  `lib/closet.js` (`relaxedLines`, `photosLine`, `outfitReason`, `woreGarments`, `longDate`),
  `lib/nightly.js` (`nextRunAt`), `lib/formatDate.js` (UTC formatting of ISO days).
- Routing: `App.jsx:229-241` (`closet/:id` comes after the static closet routes),
  `components/adminAreas.js` `ADMIN_AREAS` and `subnav`,
  `components/adminShellClasses.js:37-42` (four segments at 320px),
  `scripts/prerender-lib.mjs` `ADMIN_ROUTES`, `AdminPageHeader`.
- `frontend/CLAUDE.md` (the admin page rule, Closet admin), `docs/design-system.md`
  (One of each: `EmptyState`, `LoadState`, Button, Status mark; An instantly saved change).
- `docs/learnings.md` 2026-11-29 (four entries) and 2026-11-24 (a new changelog day
  reddens Home's visual baselines).
- `scripts/smoke.sh:653-683` (the Closet's admin and API pins).
- WAI-ARIA APG, Disclosure pattern: <https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/>.
- WAI-ARIA 1.2, `aria-current`: <https://www.w3.org/TR/wai-aria-1.2/#aria-current>.
- RFC 9110 §9.2.1, Safe methods: <https://www.rfc-editor.org/rfc/rfc9110#section-9.2.1>.

## Open questions

1. **The page will be mostly "Not planned yet" until #560 or #563 ships.** No path
   writes future days yet, apart from the nightly job's tomorrow and `POST /week/plan`
   by hand. Shipping #562 first is still right: it is read only, and the empty states
   say why. But Joey should expect a sparse week on first open. The alternative is to
   wait for #560. My recommendation is to ship.
2. **The nightly job stores a plan per occasion chip for tomorrow.** The week shows
   only the effective one. That is correct, but a chip Joey picked by hand on Today
   that differs from the override does not show here. This is by design (`effective()`
   picks the row) and needs no change unless Joey asks.
3. **Is `?day=` enough for #563?** It assumes #563 always re-reads the whole week after
   an edit. If #563 wants to re-read a single day, it can add `start`/`days` without a
   break.
4. **The subnav's More sheet moves Review and Profile one tap deeper on a phone.** If
   Joey would rather keep them as segments, the other choice is to drop Add from the
   segments (its badge would move into the sheet). The 320px browser test decides that
   six segments do not fit either way.

## Smoke check

`scripts/smoke.sh` **does pin admin routes**. For the Closet (lines 653-683) it pins:
`GET /api/closet/today` and other API routes answering 401 signed out; deep links
answering 200 for `/admin/closet/review`, `/admin/closet/today`, `/admin/closet` and
`/admin/closet/profile`; and a loop asserting the prerendered `noindex` head at the
slash form of those four. Nothing pins page content or the plan body. This PR adds
three checks, named in Task 3:

- `GET /api/closet/week unauthenticated` → 401.
- `GET /admin/closet/week (deep link)` → 200.
- `/admin/closet/week/` added to the `noindex` loop, which needs `/admin/closet/week` in
  `ADMIN_ROUTES`. Otherwise the loop fails on the deploy after merge, not in CI.

`render.yaml` has no admin closet rules (the heads sit at the slash form with no
rewrite), so it is not changed.

## Plan

Batches (agents.md: two at once, disjoint by file): **Tasks 1 and 2 in parallel**, then
3, 4 and 5 **in sequence** (they share the page, `closetClasses.js` and
`adminCopy.js`), then 6, then 7. All Sonnet. Line numbers are from `0d741ff5`.

### Task 1: Backend: `GET /api/closet/week`, a read that plans nothing

- **Do:**
  - In `closet_today_routes.py`, add the constants `WEEK_START = 6` (Sunday;
    `# #560 replaces this with profile.plan_day`), `WEEK_READ_BACK = 7` and
    `WEEK_READ_AHEAD = OVERRIDE_DAYS_AHEAD`. Add a pure `week_span(day) -> date`
    (the `WEEK_START` on or before `day`).
  - Add the models `WeekReadDayOut` (`day`, `occasion`, `bike`,
    `override: DayOverrideOut | None`, `state: str | None`,
    `plan: dict[str, Any] | None`, `notes: list[str]`, `queue_state: str | None`,
    `queue_note: str | None`, `stale: str | None`, `weather: dict[str, Any]`) and
    `WeekReadOut` (`today: date`, `start: date`, `days: list[WeekReadDayOut]`), beside
    `WeekOut`.
  - Factor `read_row(session, row, day, occasion) -> dict` (state, queue fields under
    the "pinned and worn read as not queued" rule, notes, stale) out of what `answer()`
    and `get_today` read. Make `answer()` use it for the queue fields, with identical
    output.
  - Add `@router.get("/week", response_model=WeekReadOut)` with `day: date | None`.
    It checks the window (422 with the window in `detail`), reads the profile once, all
    overrides for the span in one `SELECT`, the forecast hours for the span in one
    `hours_for_day(session, start, start+6)`, and each day's row by `effective()`'s key.
    For each day it calls `read_row` and `_weather_out(read_weather(hours, day), bike, day)`.
    It calls no `store`, no `make_plan`, no `delete` and no `commit` of a change. It does
    not take `job_lock`, and it is not in `JOB_ROUTES`.
  - Module docstring and `backend/CLAUDE.md` Week plans: one sentence on the read route.
- **Acceptance:**
  - Seven days from the Sunday of `day`'s week. `today` is the injected `today()`. With
    no `day`, the week holds today.
  - A day with no row has `state`, `plan` and `queue_state` null, `notes` `[]`, and
    `weather` filled (normals when there are no hours: `forecast: false`).
  - A projected row has its `queue_state`/`queue_note`. Pinned and worn rows read
    `"none"` and null (the same as `answer()`).
  - `stale` is `inactive` for a body naming a packed piece and `turned_down` for a piece
    with `not_today` on that day. A lock on that piece clears it. Both rows are still
    served, unchanged.
  - **Writes nothing.** A test snapshots `outfit_plans` (day, occasion, bike, state,
    body, queue fields, `planned_at`), `outfits`, `garment_feedback` and
    `closet_day_overrides` before and after `GET /week` on a seeded week that has a
    stale row, a pinned row naming an inactive piece and a waiting row. All are
    identical. No provider is built (`provider_factory=boom`, as in
    `test_closet_week.py:139`).
  - An override moves the key, and the day reads the row under the new key (or none).
    A row under the old key is not served.
  - `day` 8 back or 15 ahead → 422; 7 back and 14 ahead → 200. Signed out → 401.
  - While `job_lock` is held, the read still answers 200.
  - `test_closet_response_models.py`: the route declares its model, and the keys equal
    the body's.
  - `GET /today` output is unchanged (its existing tests pass).
- **Files:** `backend/closet_today_routes.py`, `backend/tests/test_closet_week_read.py`
  (new), `backend/tests/test_closet_response_models.py`, `backend/CLAUDE.md` (one line,
  to keep the doc in step with the route).
- **Tests:** `cd backend && ./.venv/bin/pytest tests/test_closet_week_read.py
  tests/test_closet_week.py tests/test_closet_today.py tests/test_closet_plan_queue.py
  tests/test_closet_response_models.py`. Write one full response for the seeded week
  to `backend/tests/fixtures/week_read.json`, with synthetic names, for Task 2's
  fixture.

### Task 2: Frontend: `lib/closetWeek.js` and the API helper

- **Do:** In a new `lib/closetWeek.js` (`lib/closet.js` is already 662 lines), add:
  - `loadWeek(day, { signal })`: `GET /api/closet/week` with `?day=` when given,
    returning `{ ok, status, body }`.
  - `addDays(iso, n)`: UTC arithmetic on `YYYY-MM-DD`.
  - `dayKind(entry, today)`: `past` | `today` | `tomorrow` | `future`.
  - `stateWord(entry, today)`: Projected, Pinned, Worn, Not marked worn, Nothing
    recorded, Not planned yet.
  - `weatherFor(entry)`: `plan.weather` ?? `weather`.
  - `queueLine(entry, today, now)`, using `nextRunAt('nightly', now)` and `DENVER_TIME`.
  - `staleLine(entry)`.
  - `weekPieces(days, today)`.
  - `honestyLines(days, today, now)`.
  - `woreTarget(entry, today)`: whether Wore this is offered, and the body.

  Words come from `adminCopy.closetWeek`. Create the key here with these lines only.
  Add `src/testing/weekFixture.js` from `backend/tests/fixtures/week_read.json`, and a
  vitest that compares their keys, the way `funnelFixture.js` is checked.
- **Acceptance:**
  - `addDays('2026-11-28', 1) === '2026-11-29'` with the test's timezone set to
    Pacific/Auckland and to America/Denver. The browser's zone never changes a day.
  - `stateWord` covers all six words. A past projected day is "Not marked worn".
  - `queueLine`: for a future waiting day it names tonight's time in Denver (5:17 PM
    in winter, 6:17 PM in summer). For today it points to Today. For a failed day it
    gives the prefix plus the note, the prefix once. A pinned day gets none.
  - `weekPieces` leaves out past days, worn days and transient pieces. It lists a piece
    once, under its first day, with every day it is used.
  - `honestyLines` counts text-ranked pieces by the rule in Decisions (a `photos: null`
    model day counts all its pieces, a `photos` day counts the tiles with no `image`,
    rule days count none). It names the normals days and the future waiting days.
  - `woreTarget` is null unless the day is today, has a lead, is not worn, is not stale
    and holds no transient piece.
- **Files:** `frontend/src/lib/closetWeek.js` (new), `frontend/src/lib/closetWeek.test.js`
  (new), `frontend/src/testing/weekFixture.js` (new), `frontend/src/content/adminCopy.js`
  (the `closetWeek` key, lib lines only).
- **Tests:** `cd frontend && npx vitest run src/lib/closetWeek.test.js`.

### Task 3: The page and the route wiring

- **Do:**
  - Add `pages/AdminClosetWeek.jsx`. It reads `?day=` (`useSearchParams`), calls
    `loadWeek` with an abort on unmount, handles `LoadState` and the waking line, and
    renders `AdminPageHeader` ("This week", the date range; Tomorrow and Back to this
    week in the slot), the ledger shell (an `<ol>` with an `EmptyState` fallback), and a
    page `role="alert"` line. It keeps the open day as state (default: `?day=` or today).
  - Lazy-load it in `App.jsx` as `closet/week`, before `closet/:id`.
  - Add `{ to: '/admin/closet/week', label: 'Week' }` after Today in `ADMIN_AREAS`'s
    closet pages. Add the closet `subnav`: Today, Week, Closet, Add, and More (Review,
    Profile).
  - Add `/admin/closet/week` to `ADMIN_ROUTES`.
  - Add the three smoke checks (see Smoke check).
- **Acceptance:**
  - `/admin/closet/week` renders inside `AdminShell` with Week current. On desktop,
    Week appears in the page list after Today. On a phone the segments fit at 320px,
    with Review and Profile in More.
  - `adminAreas.test.js` (pins App.jsx against `ADMIN_AREAS`) passes.
  - The build writes a `noindex` head at `/admin/closet/week/`.
  - `/admin/closet/<uuid>` still opens a garment.
  - Tomorrow and `?day=` behave as in Screens and states: next week on a Saturday, and
    focus on the row's button.
  - An empty week shows `EmptyState` with the Open Today link.
  - No copy is inline (`adminCopyScan.test.js`).
- **Files:** `frontend/src/pages/AdminClosetWeek.jsx` (new), `frontend/src/App.jsx`,
  `frontend/src/components/adminAreas.js`, `frontend/src/components/adminAreas.test.js`
  (only if it lists pages), `frontend/scripts/prerender-lib.mjs`, `scripts/smoke.sh`,
  `frontend/src/content/adminCopy.js` (the header and empty words).
- **Tests:** `npx vitest run src/components/adminAreas.test.js
  src/pages/AdminClosetWeek.test.jsx` (the shell cases: load, error, empty, Tomorrow
  on a Saturday), `VITE_DAILY_SALT=local npm run build`, and `bash -n scripts/smoke.sh`.

### Task 4: Ledger rows, This week's pieces and the footnote

- **Do:**
  - Add `components/WeekDayRow.jsx`: the `h2` disclosure button with the date, the
    Today and Tomorrow marks, `aria-current`, the occasion with its source, the weather
    line, the swatch strip (`OutfitSwatches`/`Swatch`, `aria-hidden`), the names and the
    state word with its glyph. Under it, the notes list (queue, `notes`,
    `relaxedLines`, stale). It renders `children` (the open body) and an empty
    `actions` slot for #563.
  - Add `components/WeekPieces.jsx` (the shut-by-default panel) and a footnote block
    in the page, from `weekPieces` and `honestyLines`.
  - Put the classes in `closetClasses.js`, with the container-query stack at 700px.
- **Acceptance:**
  - Each mockup row state appears with its exact word: projected, pinned, worn,
    not marked worn, nothing recorded, not planned yet, stale, waiting (future and
    today), failed and running.
  - "usual week" or "changed for this day" follows `override`.
  - The weather says forecast or normals.
  - The glyphs are `aria-hidden`, and the word is always present.
  - The pieces panel's summary counts the pieces, and opened it groups them by first
    day.
  - The footnote lines match `honestyLines`.
  - No raw colour except the garment swatches.
- **Files:** `frontend/src/components/WeekDayRow.jsx` (new),
  `frontend/src/components/WeekDayRow.test.jsx` (new),
  `frontend/src/components/WeekPieces.jsx` (new),
  `frontend/src/components/closetClasses.js`, `frontend/src/content/adminCopy.js`,
  `frontend/src/pages/AdminClosetWeek.jsx`.
- **Tests:** `npx vitest run src/components/WeekDayRow.test.jsx
  src/pages/AdminClosetWeek.test.jsx src/components/closetStyle.test.js`.

### Task 5: Day details, opened in place

- **Do:**
  - Add `readOnly` to `OutfitRows`. It hides `outfit-row-acts`, and the answers and
    status slots stay empty. Update the JSDoc.
  - Add `components/WeekDayDetails.jsx`: the weather strip (move `WeatherStrip` out of
    `AdminClosetToday.jsx` into a shared component so both pages use one), then
    `OutfitRows readOnly`, `outfitReason`, the alternatives' names, and "How these were
    picked" (a disclosure with an `h3`, the ranked-by line, `FunnelTable`, the steps
    note; hidden when there is no `funnel`). Today only gets Wore this: `POST
    /api/closet/wore` using `woreTarget`, busy while it posts, then `loadWeek` again,
    with the result in one always-mounted `role="status"`. A failure goes to the page
    alert. A not-planned day gets its line, and "Plan it on Today" on today.
- **Acceptance:**
  - The open day matches the mockup's read mode: no Swap, Build around, answers, pin or
    override.
  - Wore this appears only on today's open row when `woreTarget` allows it. Posting it
    sends the lead's slots and ids with `source: "planned"`, and then the row reads Worn.
    There is no Undo.
  - Today's page looks the same (its tests pass, and `WeatherStrip` is moved with no
    change to its markup).
  - A body without `funnel` hides the disclosure.
  - A worn day lists what was worn.
- **Files:** `frontend/src/components/OutfitRows.jsx`,
  `frontend/src/components/OutfitRows.test.jsx`,
  `frontend/src/components/WeekDayDetails.jsx` (new),
  `frontend/src/components/WeekDayDetails.test.jsx` (new),
  `frontend/src/components/WeatherStrip.jsx` (new, moved),
  `frontend/src/pages/AdminClosetToday.jsx` (import only),
  `frontend/src/pages/AdminClosetWeek.jsx`, `frontend/src/content/adminCopy.js`.
- **Tests:** `npx vitest run src/components/OutfitRows.test.jsx
  src/components/WeekDayDetails.test.jsx src/pages/AdminClosetToday.test.jsx
  src/pages/AdminClosetWeek.test.jsx`.

### Task 6: Tests, including the admin e2e

- **Do:**
  - Route `**/api/closet/week*` in `e2e/closet-mocks.js` with the fixture: a Sunday
    sitting week, with one day pinned, one with an override and waiting, two from
    normals, one stale and one not planned. A `?day=` in the next week answers the
    following week. A `POST /wore` marks today worn per page, as Today's re-plan is
    stateful (#552).
  - Add `/admin/closet/week` to `ROUTES` in `e2e/admin-closet.spec.js`. That gives no
    sideways scroll, focus rings, 44px tap targets and axe in both themes at the four
    widths.
  - Add a spec block "Week at 390px": Tab to Tomorrow, press Enter, tomorrow's row is
    open and focused. Open "How these were picked" and see the table. Open This week's
    pieces. On today, Wore this, then the row reads Worn. Then axe with a day, the
    funnel and the pieces all open, in both themes.
  - A frozen-clock case for Saturday (`page.clock`, or a fixture whose `today` is the
    Saturday): Tomorrow loads next week.
- **Acceptance:** The new tests pass locally (`npm run e2e:admin -- admin-closet`), with
  no serious or critical axe violation. The vitest suite is green. Read CI's
  `e2e-admin` shard that owns `admin-closet.spec.js`; do not claim green from a local
  run alone.
- **Files:** `frontend/e2e/closet-mocks.js`, `frontend/e2e/admin-closet.spec.js`.
- **Tests:** `cd frontend && VITE_DAILY_SALT=local npm run build && npm run e2e:admin
  -- admin-closet.spec.js`, then `npm test`.

### Task 7: Docs and changelog

- **Do:**
  - `frontend/CLAUDE.md`, Closet admin: the Week page (`AdminClosetWeek`, the ledger,
    `OutfitRows readOnly`, the shared `WeatherStrip`, `lib/closetWeek.js`, the closet
    subnav).
  - `backend/CLAUDE.md`, Week plans: `GET /week` (`day`, the window, reads only,
    `stale`, `WEEK_START` for #560), finishing Task 1's line.
  - `docs/design-system.md`: one line under Status mark or State pill saying the week's
    state words are words first, with the glyph only repeating them.
  - `frontend/changelog.md`: one bullet under the ship day, for example "Closet: a Week
    page shows the seven days' outfits, the pieces the week needs and what each plan
    rests on; Tomorrow is one tap.", linked only if the changelog links admin pages
    (it does not today, so no link).
  - `docs/learnings.md`: one decision entry ("A read-only page gets its own GET; the
    week planner is a write").
  - This doc: set it to `done`. Tick #562's boxes, and note on #563 the seams (the
    actions slot, `readOnly`, `?day=`, `read_row`).
- **Acceptance:** The docs match the code. The changelog parses (`npm run build`). If the
  ship day opens a new `## YYYY-MM-DD`, run `update-visual-baselines.yml` on the branch
  (the 2026-11-24 lesson).
- **Files:** the six docs above, plus this design doc.
- **Tests:** `VITE_DAILY_SALT=local npm run build` (the changelog parser), and
  `designConsistency.test.js`.

## Ship notes

- **Migration:** none expected. `GET /week` reads `outfit_plans`,
  `closet_day_overrides`, `weather_hours`, `garments` and `garment_feedback` as they
  are after `0035`. `neon-rehearsal` does not run.
- **Writes:** the page's only write is the existing `POST /api/closet/wore`, on today.
- **Checks:** `backend`, `frontend`, `e2e`, and `e2e-admin` (open the shard that owns
  `admin-closet.spec.js`).
- **Smoke:** three new checks (see Smoke check). They run on the deploy after merge, so
  `ADMIN_ROUTES` must carry the route, or the `noindex` loop goes red there.
- **After deploy:** open `/admin/closet/week` on a phone. Check that today is marked
  and that Tomorrow opens tomorrow (on a Saturday, next week). Expect most days to read
  "Not planned yet" until #560 or #563 (Open question 1). Run
  `./scripts/render-logs.sh 30 error`.

## Controller rulings (auto, 2026-11-29)

- Accepted: `GET /api/closet/week?day=` (read only), stale plans labelled not fixed, server-owned today.
- **Phone navigation, revised:** no new More sheet in the admin shell (that is shell scope this story does not need). If the Closet segments do not fit at 320px with Week added, the segment row scrolls horizontally like the occasion chip row (44px targets kept, the current segment scrolled into view). Cost if wrong: a less tidy phone nav; a sheet can follow later.
- Expect "Not planned yet" on most future days until #563 adds Plan the week; the page says so in one line rather than looking broken.

## Outcome

Shipped as #562. Deviations from the plan above:

- **No phone More sheet.** The Closet's six segments scroll sideways in the `AdminShell`
  strip on a phone, and the current one is moved into view by the strip's `scrollLeft`.
- **`GET /week` gained `worn`.** A worn day's entry carries the tiles of what was worn,
  resolved from `worn_garments` (the whole week in one select); the pre-final review found that the plan's
  lead is not what was worn. A deleted garment has no tile, and the page says how many
  worn pieces are no longer in the closet.
- **`shownTiles(entry)`** reads `entry.worn` on a worn day and the lead otherwise; it no
  longer searches the lead and alternatives for ids.
- Wore this stays off once recorded; a failed re-read says "Recorded as worn. The week
  could not be read again." The "This week's pieces" body is always mounted.

For #563, the seams: the `actions` slot on `WeekDayRow`, `OutfitRows readOnly`, `?day=`,
and `read_row` (only `queue_fields` is shared with `answer()`). The issue boxes and the note on #563 are for the
controller to tick, since they live on GitHub.
