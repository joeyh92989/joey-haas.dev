---
type: design
status: done
kind: UI / UX + architectural (a new read route)
mode: auto
---

# Closet What-if: the picks for a date, an occasion and a temperature (#564)

Story S20 of epic #539, shipped as one PR. Parent plan:
`2026-11-20-closet-picker-week-design.md`. It builds on the funnel (#553), the week engine
(#557), the read-only Week page (#562, `2026-11-29-closet-week-page-read-design.md`) and
Week editing (#563, `2026-11-30-closet-week-page-edit-design.md`), and uses the seams #563
left for it. Line numbers are from `main` at `8a9703a9`. The repo is public, so no real
garment names appear in this doc, the tests or the fixtures.

## Problem

To trust the picker, the owner wants to try it: pick a date, an occasion and a
temperature, and see what the rules would choose and why, without changing any plan.
Today the only way to see the picker work is on a real day, and every way to ask it
(`POST /plan`, `POST /week/plan`, `GET /today` on a stale row) stores what it makes. #564's
criteria:

- A what-if view takes a date, an occasion and a temperature and shows the rule picks and
  the funnel (S9).
- It writes nothing to `outfit_plans` and calls no model unless asked.
- Tests: nothing is stored; the funnel matches the picker for the same inputs.

Out of scope (issue): model-ranked what-ifs.

## Scope

**In:**

- A read-only route, `GET /api/closet/whatif`, that runs `make_plan(use_model=False)` with
  an optional typed weather read and returns the body. No store, no model, no lock.
- A second view of the Week page (`/admin/closet/week?view=whatif&...`), reached from a
  What-if button in the page header, with a form (date, low, high, occasion chips, Bike)
  and a result (the lead as rows, the alternatives as boards, the funnel table, a "Not
  stored" line).
- Defaults: the date's own read (forecast, else the month's normals) and the date's
  effective occasion and bike.
- Tests (backend, vitest, admin e2e), one smoke check, docs and the changelog.

**Out:**

- Model-ranked what-ifs (issue), and any "use this as the plan" button (a write; the Week
  page's own controls do that).
- Rain and snow as inputs (Open question 3).
- Build around (a lock) and Match this (a photo) in what-if.
- Counting this week's projected or pinned days (CHOSEN.md: real wears only).
- Any change to Today, the week engine, the queue or the stored body's shape.

## Solution

One new GET reads the same inputs `make_plan` reads, swaps in a typed weather read when
the owner typed one, and returns the body `make_plan` builds. Nothing calls `store`, the
provider is never built and `job_lock` is never touched. The page is a second view of the
Week page, driven by URL parameters, that renders the body with the components Today and
the Week page already use (`OutfitRows readOnly`, `OutfitBoard`, `FunnelTable`).

```mermaid
sequenceDiagram
    participant P as Week page (view=whatif)
    participant R as GET /api/closet/whatif
    participant M as make_plan(use_model=False, read=…)
    participant DB as Postgres (reads only)
    P->>R: day, occasion?, bike?, low?, high?
    R->>DB: profile, override (effective), weather hours for day
    alt low and high given
        R->>R: WeatherRead(low, high, dry, typed=True)
    else neither
        R->>R: read_weather(hours, day) (forecast, else NORMALS)
    end
    R->>M: day, occasion, bike, read
    M->>DB: pieces + real wears ≤ day, feedback_in_force(day, occasion), worn outfits, Not-this keys
    M-->>R: body (lead, alternatives, funnel, relaxed, short, weather)
    Note over R: no store(), no provider, no job_lock, no projection
    R-->>P: {today, first, last, day, occasion, bike, defaults, temps, day_weather, plan}
    P->>P: OutfitRows readOnly · OutfitBoard alts · FunnelTable · "Not stored."
```

```mermaid
flowchart LR
    Q{low and high in the query?} -- both --> T[typed read: low, high, dry, no hours]
    Q -- neither --> H{cached hours for the day?}
    Q -- one only --> E[422]
    H -- yes --> F[forecast read]
    H -- no --> N[the month's NORMALS]
    T --> MP[make_plan use_model=False]
    F --> MP
    N --> MP
```

## Architecture decision

**Question 1: how does What-if plan without storing?**

| Option | What it is | For | Against |
|---|---|---|---|
| **A. A new `GET /whatif` over `make_plan(use_model=False, read=…)` (chosen)** | One route, one new keyword on `make_plan` (`read`), no `store` call. | `make_plan` already "stores nothing" (its docstring, `closet_today_routes.py:891`); every writer of `outfit_plans` is `store()` or the week engine's, so a route that never calls them cannot write a plan row. The funnel is the picker's by construction (the 2026-11-29 decision: one `RULES` table), which is the issue's test. GET makes it cacheable-never-harmful and safe on page open (the 2026-11-29 "a read-only page gets its own GET" decision). | `make_plan` gains a parameter that only this route uses. `make_plan` ends its reads with `session.commit()` (`:961`), an empty commit on this path; the test proves nothing changed rather than relying on "no commit". |
| B. `POST /week/plan` with a `dry_run` flag | Reuse the week engine. | Projection and look-ahead come free. | The engine is a write path under `job_lock` (409 when busy); a flag that skips its writes puts a read inside every writer's code path, the exact risk of the 2026-11-29 writer lesson. CHOSEN.md rules the projection out anyway. Rejected. |
| C. Compute in the browser | A JS copy of the rules, as the mockup does. | No route. | A second rules table that drifts: the opposite of #553's decision, and the issue's "matches the picker" test could not be honest. Rejected. |
| D. `GET /candidates` per slot | Existing read route. | No new route. | Gives ranked candidates for one slot, not the outfits, the funnel or the relaxed steps; five calls per change. Rejected. |

**Question 2: how is a typed temperature turned into a weather read?**

`closet.read_weather(hours, day)` (`closet.py:165`) needs hours, but what it returns does
not: `WeatherRead` (`:146`) is `low`, `high`, `wet`, `snow`, `forecast` and the strip's
`hours`. `targets` (`:233`), `layer_slots` (`:225`), the season rule (`clearly_out_of_season`,
`:357`, reads `read.low`) and `_stage_numbers` (`:684`) read only `low` and `high`;
`score` reads `snow` (the boot bonus). So a typed read is built directly, with no fake
hours:

```python
closet.WeatherRead(low=low, high=high, wet=False, snow=False, forecast=False, typed=True)
```

`WeatherRead` gains `typed: bool = False` (default: every existing caller and stored body is
unchanged). `read_sentence` (`:199`) treats a typed read like a forecast (the
"Cold morning, mild afternoon — layer for a 23° swing." sentence, which needs only the two
temperatures) instead of "No forecast yet; dressed for a typical December day.", which
would be false. `_weather_out` (`closet_today_routes.py:720`) is not changed, so no stored
body or fixture gains a key; the route says where the temperatures came from in its own
`temps` field. `closet_rank.build_prompt` reads `read.forecast` (`closet_rank.py:246`) but
is never reached with `use_model=False`.

A typed read is dry: no rain, no snow (Open question 3). Untyped, the route reads the
day's hours once, with the same `read_weather` call `make_plan` makes, and passes that
read in (`read=typed if typed is not None else day_read`). The same read also answers
`day_weather`, so the request reads the hours once, and a what-if on today with the
defaults is the picker's own question, wet and snow included.

**Question 3: what does What-if count?**

| Input | What-if | Why |
|---|---|---|
| Real wears (`wears`, `outfits`) | Counted, up to the date (`load_pieces`, `worn_outfits`) | CHOSEN.md: real wears only. |
| This week's projected and pinned plans | **Not counted** (`projected=None`, `reserved=∅`) | CHOSEN.md ruling. Simplest honest rule; the page says so. |
| `feedback_in_force(day, occasion)` | **Applied**: that date's `not_today` / `too_cold` / `too_warm` rows and the occasion's `never_for_occasion` rows | The issue's test is "the funnel matches the picker for the same inputs": the picker for that day applies both. The "turned down" stage shows the count. (The mockup applied only never-rules; this doc departs, see Mockup.) |
| `declined_today` (Not-this outfits for that day, occasion and bike) | Applied, as `make_plan` does | Same reason: the picker would skip them. They are real records. |
| Profile repeat windows | The profile's | Same as the picker. |
| A lock or a transient piece | None | Out of scope. |

**Question 4: does it touch the stored row?** No. The route never reads the day's
`outfit_plans` row (it has no use for it), never calls `store`, `make_week`, `follow_on`
or `plan_reserved`, and `make_plan` itself writes nothing. Tests assert the row count and
every column of a seeded projected, pinned and worn row, plus `garment_feedback`,
`outfits`, `wears`, `closet_day_overrides` and `closet_settings`, are unchanged after a
what-if.

**Chosen: A, the direct typed read, real wears plus feedback in force, no row read.** What
they give up: a what-if for a day later this week can name a top the week already plans
for Monday (the page says "This week's planned days are not counted"), and a typed
temperature cannot say rain or snow.

### The route

`GET /api/closet/whatif?day=&occasion=&bike=&low=&high=` (admin, in
`create_closet_today_router`, beside `read_week`; not in `JOB_ROUTES`):

| Param | Rule | Default |
|---|---|---|
| `day` | today − `WEEK_READ_BACK` (7) to today + `WHATIF_AHEAD` (365), else 422 | the server's today |
| `occasion` | one of `OCCASIONS` (`_occasion`), else 422 | `effective(profile, override, day)` |
| `bike` | bool | `effective(...)` |
| `low`, `high` | integers −20..110 (`Query(ge=, le=)`); both or neither, else 422 "Give both a low and a high, or neither"; `low ≤ high`, else 422 "The low must not be above the high" | neither: the day's read |

Answer, `WhatIfOut` (pydantic, in `closet_today_routes.py` beside `WeekReadOut`):

```text
today: date            the server's today (the page never uses the browser's)
first, last: date      the range `day` accepts (the date input's min and max)
day, occasion, bike    what was asked, defaults filled in
defaults: {occasion, bike}   the date's effective occasion and bike (override included)
temps: "typed" | "forecast" | "normals"
day_weather: {...}     `_weather_out` of the date's own read (forecast or normals),
                       for "Use the forecast" / "Use December normals"
plan: dict             `make_plan`'s body, as stored bodies are (open JSONB shape)
```

`plan.weather` is the read the picks used (typed or not). Pinned by
`test_closet_response_models.py` (count 41 → 42).

### `make_plan` change

One keyword, `read: closet.WeatherRead | None = None`. When given, `make_plan` uses it in
place of `closet.read_weather(await weather.hours_for_day(session, day), day)` (`:944`).
Every existing caller passes nothing and is unchanged. The docstring says the keyword is
What-if's.

## Decisions

- **The server fills the defaults (my call).** With no `low`/`high` the route reads the
  date (forecast, else normals) and with no occasion or bike it uses `effective()`. The
  client never computes a default, so the page cannot disagree with the picker about what
  a day "usually" is. `day_weather` comes back on every answer, so "Use the forecast" can
  name its numbers without a second call.
- **Typed or not is the client's state, sent as presence of `low`/`high` (my call).** The
  form starts untyped (fields show `day_weather`'s numbers, `temps` says where they came
  from). Editing either field makes both typed; "Use the forecast" (or "Use December
  normals") drops both from the URL. This keeps rain and snow on an untyped day.
- **Feedback in force applies (my call).** See Question 3. A `too_warm` answer for that
  date still holds when the owner types a colder day (Open question 1).
- **Date range: 7 days back to 365 ahead (my call).** Back matches `GET /week`
  (`WEEK_READ_BACK`); a year ahead lets the owner try a March day in November (normals).
  Wears count up to the date, so a far date sees every piece rested.
- **What-if lives on the Week page as a second view, in the URL (my call).** #563 left the
  seams: the header's actions list and `?day=` as the only URL state. Params:
  `view=whatif`, `on` (the what-if date; `day` keeps meaning the week to go back to),
  `occasion`, `bike` (`1`/absent), `low`, `high`. Why URL: reload and Back work, the e2e
  can open the view directly, and leaving the view is plain navigation. Entering the view
  pushes a history entry; field edits replace it, so Back returns to the week, not through
  every keystroke.
- **The page splits at the top, not inside the 978-line ledger (my call).**
  `AdminClosetWeek` becomes a two-line switch on `view`; the existing function is renamed
  `WeekLedger` in the same file, and the view is a new `ClosetWhatIf.jsx`. Leaving the
  ledger unmounts it, which aborts a running Try now loop through the controller it
  already has; so the What-if button is off while `busy` (one write at a time).
- **The date the view opens on (my call):** the open day of the ledger if one is open,
  else the server's today.
- **Requests: debounced and aborted (my call).** Date, chips and Bike fetch at once; the
  number fields fetch 400 ms after the last keystroke or on blur/Enter. Each request
  aborts the one before (`AbortController`). Client checks first: one of low/high empty,
  or low above high, sends nothing and shows the line under the fields.
- **The picks: rows for the lead, boards for the alternatives (my call).** The lead is
  `OutfitRows readOnly` (names, slots, qualifiers, readable and accessible); the two
  alternatives are `OutfitBoard` with their names beside, as `WeekDayDetails` draws them.
  The funnel is `FunnelTable` open (not behind `FunnelPanel`'s disclosure: the funnel is
  what What-if is for), with the steps note.
- **Words:** `adminCopy.closetWeek.whatIf`. Helpers in a new `lib/closetWhatIf.js`, not in
  `closetWeek.js` (288 lines, the read's helpers) or `closetWeekEdit.js` (the writes).

## Mockup

**Chosen:** `docs/planning/mockups/2026-11-29-closet-week-page/a-ledger.html`, direction A
"Ledger, one day opens in place", in its **"#564 what-if"** story mode (the `Story` chips in
the mock bar; the What-if button appears in the page header). CHOSEN.md (auto mode,
2026-11-29) records the pick. Its rulings bind this doc:

- What-if takes a low **and** a high (warmth targets need both).
- What-if ignores this week's projected days and counts real wears only.

**Where this doc departs from the mockup:**

- The mockup applies only never-for-occasion answers. Here every answer in force for that
  date applies (Question 3), so the funnel matches the picker.
- The mockup computes in the browser; here the server answers (Question 1).
- The mockup shows one outfit; here the lead plus the two alternatives, as the picker
  makes three.
- The mockup's single "Use the forecast for that day" also covers normals; here the label
  says which ("Use the forecast" / "Use December normals"), from `day_weather.forecast`.
- Added lines the mockup lacks: "This week's planned days are not counted." and a
  rain/snow note when the date's forecast had them and the owner typed temperatures.

## Screens and states

All words in `adminCopy.closetWeek.whatIf`; the writing step may tune them, not their
meaning.

**Header.** On the week view, a `What-if` button (`btn('plain','sm')`) joins Tomorrow and
Redo the week; off while `busy`. On the what-if view the header is "This week" with
description "What-if", and one action, "Back to the week" (drops the what-if params, keeps
`day`).

**The form** (a `closetCard`, `aria-label` "What-if", `h2` "What-if"):

- Lede: "Try a day. Rule picks only: no model call, and nothing is stored."
- Fields row (wraps): Date (`type="date"`, `min`=`first`, `max`=`last` once known), "Low,
  °F" and "High, °F" (`type="number"`, `inputMode="numeric"`, −20..110), each a visible
  label; a ghost button "Use the forecast" or "Use December normals" only while typed.
- Source line under the fields: "Temperatures from the forecast for that day." /
  "Temperatures from December normals; no forecast yet." / "Temperatures you typed. A
  typed day is dry." (+ " The forecast says rain." when `day_weather.wet`, "snow" when
  `snow`).
- Occasion chip row with the visible label "Occasion" (`aria-pressed`, the six
  `OCCASION_LABELS`), and a Bike chip. A hint after the chips when they differ from
  `defaults`: "Usually Office on Wednesdays." with a link-button "Use the usual".
- Validation line (`role="alert"`, `aria-describedby` on both fields, `aria-invalid`): "Give
  both a low and a high." / "The low must not be above the high." / the server's 422
  `detail` in its own words.

**The result** (a `closetCard`, `aria-label` "The picks", `aria-busy` while a request is
out):

- `h2`: "Wednesday, Dec 3: Office by bike, 28° to 45°" (`WEEKDAY_LONG`, UTC-read days as
  `closetWeek.js` does).
- `WeatherStrip` with `plan.weather` (its sentence; no hours when typed).
- The lead: `OutfitRows readOnly`, then `outfitReason(lead)`.
- `relaxedLines(plan)`, `shortLines(plan)`, `sharedTopLine(plan)` from `lib/closet.js`, as
  Today shows them.
- Alternatives: "Or" list, `OutfitBoard` + names, as `WeekDayDetails`.
- **"Not stored" line** (mono, dashed, `WHATIF_KEPT`): "Not stored. These are the rule
  picks for Wednesday; its plan is unchanged. This week's planned days are not counted."
- `h2` "How these were picked", `FunnelTable funnel={plan.funnel} occasion={occasion}`, the
  steps note, and `footnoteLine`-style counts ("N pieces fit; M worn too recently").
- A visually hidden `role="status"` line, the page's one announcement: "Picks for
  Wednesday, Office, 28° to 45°: 4 pieces." (or the empty line). The result card itself is
  not a live region.

**States:**

| State | What shows |
|---|---|
| First load | The form (fields empty, disabled) and `LoadState loading` in the result. |
| Updating | The previous result stays, `aria-busy`, a muted "Updating…" line; no layout jump. |
| Typed | Source line "Temperatures you typed…", the Use-the-forecast button. |
| From normals | Source line names the month; the strip's sentence is the normals one. |
| Nothing fits (`lead` null, `model_note` `NOTHING_TO_WEAR`) | "Nothing in the closet fits these inputs." The funnel still shows (it says why); no rows, no alternatives. |
| Empty closet (`plan.footnote.active` is 0) | `EmptyState`: "Nothing in the closet yet", action "Add a piece" → `/admin/closet/add`. |
| Funnel missing | Cannot happen (made fresh), but `FunnelTable` renders nothing without one. |
| Client validation | The alert line; no request; the last result stays, marked "These picks are for the last valid inputs." |
| 422 from the server | The `detail` in the alert line; the last result stays with the same mark. |
| Network/500 | `LoadState failed` in the result with Retry; the form stays usable. |
| 401 | The admin shell's sign-in redirect, as every admin page. |
| Bad URL params (`on` not a date, `low` not a number) | Dropped on read (`whatIfParams`), so the server's defaults apply. |

## Responsive, theme and a11y

- **390px:** the fields wrap two to a row (date full width); inputs and chips 44px tall
  (`2.75rem`); the occasion chips scroll sideways in the Week page's padded scroller (focus
  rings whole, the #563 fix); the funnel table scrolls in its `role="region"` with
  `tabIndex=0` and a label (already in `FunnelTable`); `OutfitRows` stacks on the 700px
  container as on the ledger. No sideways page scroll at 320, 390, 768, 1280.
- **Theme:** tokens only (`--surface`, `--line-card`, `--text-2`, the funnel tones from
  `closetClasses.js`); the dashed "Not stored" box uses `--line-card` (a 3:1 mark is not
  needed: it is decoration around text in `--text-2`). Both themes in the e2e axe run;
  `designConsistency.test.js` covers the new classes.
- **a11y:** one `h1` (the header); `h2`s for What-if, the picks, How these were picked.
  Visible labels on every field; chips are `aria-pressed` buttons in a labelled group.
  Errors are `role="alert"` and tied to the fields. One polite status line announces a
  new result; focus never moves on a result (the owner is typing). "Back to the week"
  returns focus to the What-if button (the ledger remounts; focus by `data-week-whatif`).
  Rings: the admin `outline-offset-2 outline-ring`.

## Sources

- Issue #564; epic #539; #553 (funnel), #557 (week engine), #562, #563.
- `backend/closet.py`: `WeatherRead` `:146`, `read_weather` `:165`, `read_sentence` `:199`,
  `layer_slots` `:225`, `targets` `:233`, `clearly_out_of_season` `:357`, `RULES` `:383`,
  `candidates` `:579`, `_stage_numbers` `:684`, `funnel` `:695`, `funnel_out` `:750`,
  `template` `:856`, `NORMALS` `:126`.
- `backend/closet_today_routes.py`: `WEEK_READ_BACK` `:180`, `load_pieces` `:454`,
  `worn_outfits` `:492`, `declined_today` `:554`, `feedback_in_force` `:589`, `effective`
  `:670`, `_weather_out` `:720`, `make_plan` `:891` (weather read `:944`, the empty commit
  `:961`), `read_week` `:1359`, `plan_reserved` `:1551`, `candidates` `:2203`.
- `backend/weather.py` `hours_for_day` `:190` (a cache read, no fetch).
- `backend/closet_rank.py:246` (`read.forecast` in the prompt; not reached).
- `backend/CLAUDE.md` → Closet: Funnel, Week plans (incl. `GET /week` and editing),
  Piece feedback, Planning queue.
- `frontend/src/components/FunnelTable.jsx` (its docstring names #564),
  `OutfitBoard.jsx`, `OutfitRows.jsx`, `WeekDayDetails.jsx` `:230-330`, `WeatherStrip.jsx`,
  `WeekActions.jsx`; `frontend/src/pages/AdminClosetWeek.jsx` `:64`, header `:827`;
  `frontend/src/lib/closetWeek.js`, `lib/closet.js` (`funnelTable` `:608`, `OCCASION_LABELS`
  `:361`); `frontend/CLAUDE.md` → Closet Week.
- `docs/planning/2026-11-29-closet-week-page-read-design.md` (Outcome);
  `docs/planning/2026-11-30-closet-week-page-edit-design.md` (Decisions → Seams for #564,
  Outcome).
- `docs/learnings.md` 2026-11-29: the funnel from one rules table; a read-only page gets
  its own GET; a new row state vs every writer; an outage is not a strike.
- `docs/design-system.md`: Page types (Tool), Charts and tools (chips, collapsed panel,
  scrolling table region).
- `scripts/smoke.sh` `:655-690`.

## Open questions

1. **Day answers under typed temperatures.** A `too_warm` answer for Wednesday still
   removes the piece when the owner types a cold Wednesday. Recommendation: keep it (the
   picker would); the funnel's "turned down" row shows it. Cost if wrong: one clause in the
   route to drop `too_cold`/`too_warm` rows when typed.
2. **Range.** 7 back to 365 ahead. Recommendation: keep; tell me if a past date should be
   refused (its plan was made with that day's real feedback, which is applied).
3. **Rain and snow.** A typed day is dry. Recommendation: ship dry and say so; add a Rain /
   Snow chip pair later if the boot bonus matters.
4. **"Make this the plan".** Not offered. Recommendation: no; it is a write with pin and
   queue semantics, and the Week page already has Swap and the occasion chips.

## Smoke check

`scripts/smoke.sh` pins the Closet's API routes as 401 when signed out (`:655-674`). One new
check (Task 1), beside the `GET /api/closet/week` one:

```bash
check_equals "GET /api/closet/whatif unauthenticated" \
  "$(http_status "$API_URL/api/closet/whatif")" "401"
```

No new page route: the view is `/admin/closet/week?view=whatif`, already a deep link (200)
and `noindex`. `render.yaml` is not changed.

## Plan

Batches (agents.md: two at once, disjoint by file): **Task 1 and Task 2 in parallel**
(Task 1 owns `backend/` and `scripts/smoke.sh`; Task 2 owns `lib/closetWhatIf.js` and the
`whatIf` copy, built against the response shape in this doc). Then Task 3, Task 4 and
Task 5 in sequence (they share `AdminClosetWeek.jsx`, `adminCopy.js`, `closetClasses.js`
and the e2e files). All Sonnet. Every brief names every CI gate: frontend `npm run lint`,
`npm run format:check`, the build and `npm test`; backend `ruff`, `pip-audit` and the
targeted `pytest`; the pinned route count. No agent claims green before reading CI.

### Task 1: Backend: `GET /api/closet/whatif`

- **Do:**
  - `closet.WeatherRead` gains `typed: bool = False`; `read_sentence` treats `typed` like
    `forecast` (the temperature sentence; no rain or snow clause since both are False).
  - `make_plan` gains `read: closet.WeatherRead | None = None`, used in place of the hours
    read when given. Docstring updated.
  - `WHATIF_AHEAD = 365`; `WhatIfOut`; `GET /whatif` in `create_closet_today_router` as in
    "The route": validates `day`, `occasion`, `low`/`high` (both or neither, `low ≤
    high`, −20..110); reads profile, override and the day's hours once; builds the typed
    read or passes `None`; calls `make_plan(session, day, occasion, bike, read=…,
    use_model=False)` with no `projected`, `reserved`, `lock_id` or `extra`; never calls
    `store`, `plan_reserved`, `make_week`, `follow_on`, `rank` or `provider_factory`;
    takes no `job_lock`.
  - Fixture writer `WRITE_WHATIF_FIXTURE=1` → `backend/tests/fixtures/whatif.json` (three
    answers: forecast day, typed cold day with an outer and mid, nothing fits), synthetic
    garment names.
  - `test_closet_response_models.py` count 41 → 42.
  - `scripts/smoke.sh`: the 401 check above.
- **Acceptance:**
  - Nothing is stored: after what-ifs (typed and not, today and +3), the rows and every
    column of `outfit_plans` (seeded projected, pinned with `swapped`, worn, and a
    `waiting` one), `outfits`, `wears`, `garment_feedback`, `closet_day_overrides` and
    `closet_settings` are unchanged; no row exists for a date that had none.
  - No model: a `provider_factory` that raises when called is never called; `ranked_by`
    is `template`, `model_note` is None (or `NOTHING_TO_WEAR`).
  - No lock: the route answers 200 while the test holds `job_lock`.
  - The funnel matches the picker: with no provider, `GET /today`'s stored body for today
    and a what-if for today with the same occasion and bike have equal `funnel`, `relaxed`,
    lead ids and alternative ids.
  - Typed read: `low=20&high=35` adds `outer` and `mid` to the funnel's slots; `low=70&
    high=85` has neither; `temps` is `typed`, `plan.weather.forecast` is False and the
    sentence is not the normals one. Untyped with cached hours: `temps` `forecast`; with
    none: `normals` and `NORMALS[month]`.
  - Real wears only: a top planned (projected) for the day before is still in the
    what-if's top pool; a top worn (a `wears` row) the day before is cut by `repeat`.
  - Feedback: a `not_today` for that date and a `never_for_occasion` for the occasion
    both show in the `turned_down` stage; a `not_today` for another date does not.
  - Defaults: no `occasion`/`bike` → `effective()` (an override honoured); `defaults`
    echoes it.
  - 422: `low` only; `high` only; `low > high`; `low=-21`; `day` 8 days back; `day` 366
    ahead; `occasion=gala`. 401 signed out.
  - Every existing `make_plan` caller is unchanged (the existing closet suites pass).
- **Files:** `backend/closet.py`, `backend/closet_today_routes.py`,
  `backend/tests/test_closet_whatif.py` (new), `backend/tests/fixtures/whatif.json` (new),
  `backend/tests/test_closet_response_models.py`, `backend/tests/test_closet.py`
  (`read_sentence` typed), `scripts/smoke.sh`.
- **Tests:** `cd backend && pytest tests/test_closet_whatif.py tests/test_closet.py
  tests/test_closet_response_models.py tests/test_closet_funnel.py
  tests/test_closet_today.py tests/test_closet_week_read.py`, `ruff check . && ruff format
  --check .`.

### Task 2: Frontend lib: `lib/closetWhatIf.js`

- **Do:**
  - `loadWhatIf(query, {signal})` → `{ok, status, body}` (as `loadWeek`; a 422 returns its
    `detail`).
  - `whatIfParams(searchParams)` → `{on, occasion, bike, low, high}`, dropping invalid
    values (not an ISO date, not an integer in −20..110, unknown occasion); `typed` true
    only when both `low` and `high` are present.
  - `whatIfSearch(state, day)` → the URL params (`view=whatif`, `on`, `occasion`, `bike=1`
    or absent, `low`/`high` only when typed; keeps `day`); `whatIfQuery(state)` → the API
    query string.
  - `checkTemps(low, high)` → `null` | `'both'` | `'order'`.
  - Words: `headline(body)`, `sourceLine(body)`, `useWeatherLabel(body)` ("Use the
    forecast" / "Use December normals"), `usualHint(body)` (null when the chips match
    `defaults`), `notStoredLine(body)`, `statusLine(body)`.
  - `adminCopy.closetWeek.whatIf`: every string in Screens and states.
- **Acceptance:** every function unit-tested, including bad params, typed vs untyped
  search, the normals label naming the month, UTC day reading (no zone moves a day), and
  `usualHint` with an override.
- **Files:** `frontend/src/lib/closetWhatIf.js` (new), `frontend/src/lib/closetWhatIf.test.js`
  (new), `frontend/src/content/adminCopy.js` (the `whatIf` key only).
- **Tests:** `cd frontend && npx vitest run src/lib/closetWhatIf.test.js`.

### Task 3: The What-if view

- **Do:**
  - `AdminClosetWeek.jsx`: the default export becomes the switch on `view`; the current
    function is renamed `WeekLedger` (no other change to it) and gets the header's
    What-if button (off while `busy`; pushes `?view=whatif&on=<open day or today>&day=…`).
  - `components/ClosetWhatIf.jsx` (new): the header ("This week" / "What-if", Back to the
    week), the form and the result per Screens and states; `useSearchParams` as the only
    state for inputs (replace on edit, push on enter); local state only for the typed-but-
    not-yet-sent field text, the response and the request status. Debounce 400 ms on the
    number fields; abort the previous request; client validation via `checkTemps`.
  - Reuse `WeatherStrip`, `OutfitRows readOnly`, `OutfitBoard`, `FunnelTable`,
    `LoadState`, `EmptyState`, `relaxedLines`/`shortLines`/`sharedTopLine`,
    `outfitReason`.
  - `closetClasses.js`: `WHATIF_FORM`, `WHATIF_FIELDS`, `WHATIF_FIELD`, `WHATIF_KEPT`
    (tokens only).
- **Acceptance:**
  - Opening `?view=whatif` with no `on` asks the server for today and fills the fields
    from `day_weather`; editing Low sends both temperatures; Use the forecast drops them.
  - The lead rows have no Swap, Build around or answers; alternatives draw as boards.
  - The funnel table and the Not-stored line always show with a result.
  - Low above high shows the alert and sends nothing; a 422 shows the server's words.
  - Back to the week returns to the ledger on the same `day` with focus on the What-if
    button; browser Back does the same.
  - The ledger's What-if button is off while a write runs.
- **Files:** `frontend/src/pages/AdminClosetWeek.jsx`,
  `frontend/src/pages/AdminClosetWeek.test.jsx`, `frontend/src/components/ClosetWhatIf.jsx`
  (new), `frontend/src/components/ClosetWhatIf.test.jsx` (new),
  `frontend/src/components/closetClasses.js`, `frontend/src/content/adminCopy.js`.
- **Tests:** `cd frontend && npx vitest run src/components/ClosetWhatIf.test.jsx
  src/pages/AdminClosetWeek.test.jsx src/lib/closetWhatIf.test.js`.

### Task 4: Tests, including the admin e2e

- **Do:**
  - `src/testing/whatIfFixture.js` = `backend/tests/fixtures/whatif.json`, with a vitest
    comparing them (as `weekFixture.js`); component tests build bodies from it.
  - `e2e/closet-mocks.js`: route `**/api/closet/whatif*`: with `low`/`high` ≤ 40 answer
    the typed-cold fixture, `occasion=event` the nothing-fits one, else the forecast one;
    echo `day`, `occasion`, `bike` from the query; `low > high` answers the server's real
    422 body. Count requests per page so the test can prove no POST was sent.
  - `e2e/admin-closet.spec.js`: add `/admin/closet/week?view=whatif` to `ROUTES` (no
    sideways scroll, rings, 44px, axe at four widths, both themes). A block "What-if at
    390px": from the week, press What-if; the form fills from the forecast; type Low 20,
    High 35 → the result shows Outer and the Not-stored line; Use the forecast; choose
    Event → the nothing-fits line with the funnel; Low 50 High 40 → the alert, no request;
    Back to the week → the ledger with focus on What-if. Assert no non-GET request to
    `/api/closet/*` during the block. axe with the result shown, both themes.
- **Acceptance:** new tests pass locally (`npm run e2e:admin -- admin-closet.spec.js`) with
  no serious or critical axe violation; vitest green. Read CI's `e2e-admin-shard` jobs that
  own `admin-closet`; do not claim green from a local run alone.
- **Files:** `frontend/src/testing/whatIfFixture.js` (new),
  `frontend/src/testing/whatIfFixture.test.js` (new), `frontend/e2e/closet-mocks.js`,
  `frontend/e2e/admin-closet.spec.js`.
- **Tests:** `cd frontend && VITE_DAILY_SALT=local npm run build && npm run e2e:admin --
  admin-closet.spec.js`, then `npm test`, `npm run lint`, `npm run format:check`.

### Task 5: Docs and changelog

- **Do:**
  - `backend/CLAUDE.md` → Closet, Week plans: `GET /whatif` (params, defaults, 422s; rule
    picks via `make_plan(use_model=False, read=…)`; real wears, feedback in force and
    Not-this keys; no projection or reserve; stores, ranks and locks nothing; empty
    commit only); `WeatherRead.typed` and `read_sentence`.
  - `frontend/CLAUDE.md` → Closet Week: the `view=whatif` switch (`WeekLedger` /
    `ClosetWhatIf`), its URL params (`on`, `occasion`, `bike`, `low`, `high`; `day` kept),
    `lib/closetWhatIf.js`, the debounce and abort, the fixture.
  - `docs/design-system.md` → Charts and tools: one paragraph, "A what-if": a Tool card
    of inputs over a result card that ends in a "Not stored" line, a single status line
    announcing results, focus never moved.
  - `docs/learnings.md`: one decision entry, "A what-if is the picker with a given weather
    read and no store", with the cost (a `make_plan` keyword only one route uses; this
    week's plans not counted).
  - `frontend/changelog.md`: one bullet under the ship day, e.g. "Closet: What-if on the
    Week page shows what the rules would pick for any date, occasion and temperature, and
    why. Nothing is saved." No link (admin).
  - This doc: `status: done`, an Outcome section.
- **Acceptance:** docs match the code; the changelog parses (`npm run build`). If the ship
  day opens a new `## YYYY-MM-DD`, run `update-visual-baselines.yml` on the branch and
  push an empty commit (the 2026-11-24 lesson).
- **Files:** the five docs above and this design doc.
- **Tests:** `cd frontend && VITE_DAILY_SALT=local npm run build && npx vitest run
  src/designConsistency.test.js`.

## Ship notes

- **Migration:** none expected. `WeatherRead.typed` is an in-memory field with a default;
  no column, no stored body key. `neon-rehearsal` does not run.
- **Data:** the route writes nothing; the deploy rewrites no row.
- **Checks:** `backend`, `frontend`, `e2e`, and `e2e-admin` (open the `cd-1..3` shards
  that own `admin-closet.spec.js`); `test_closet_response_models.py` count 42.
- **Smoke:** one new check (`GET /api/closet/whatif` → 401); it runs on the deploy after
  merge.
- **After deploy:** on a phone, open `/admin/closet/week`, press What-if; try today with
  the defaults (the picks should match Today's rule picks when Today is not model-ranked),
  then a typed 20° to 35° day and an occasion change; confirm the Week page is unchanged
  after Back. Run `./scripts/render-logs.sh 30 error`.

## Controller rulings (auto, 2026-11-30)

- Accepted: the typed WeatherRead (no fake hours) with `make_plan(read=)`; `feedback_in_force` and the date's Not-this outfits apply (needed for "the funnel matches the picker"), with no `projected`/`reserved` per CHOSEN.md and a line saying so; What-if as a second view of the Week page on URL params, server-filled defaults.
- The planner's settled open questions stand: day answers apply under typed temperatures; dates −7 to +365; no Rain/Snow input; no "make this the plan" button (What-if stores nothing — a follow-up if wanted).
- Tasks 1 and 2 run in one agent, one after the other (they would share the worktree's git index).

## Outcome (2026-11-30)

Shipped as planned: `GET /whatif`, `lib/closetWhatIf.js`, `ClosetWhatIf.jsx` and the
`WeekLedger` / `ClosetWhatIf` switch. Deviations:

- **Bike is `1`, `0` or absent** in the URL (absent = the date's own), not `1`/absent.
- **Out-of-range temperatures** get a `needRange` line from the client check.
- **The funnel table is always visible** (no disclosure): the funnel is the point of the view.
- **Back to the week uses history** when the ledger pushed the entry, else pushes the week.
- Temps in the URL get the same low/high check on load, and changing date, occasion or Bike
  clears the temperature alert.
