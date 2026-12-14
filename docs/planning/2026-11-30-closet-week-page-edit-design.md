---
type: design
status: done
kind: UI / UX + feature + architectural (routes change)
mode: auto
---

# Closet Week page, editing and full redo (#563)

Story S19 of epic #539, shipped as one PR. Parent plan:
`2026-11-20-closet-picker-week-design.md`. It builds on the read-only Week page (#562,
`2026-11-29-closet-week-page-read-design.md`), the week engine (#557, migration `0034`),
the planning queue (#558, migration `0035`) and the piece answers (#551, #552). Next
comes #564 (what-if). This doc keeps #563 to its own scope and says where #564 plugs in.
Line numbers are from `main` at `bf2e252a`. The repo is public, so no real garment names
appear in this doc, the tests or the fixtures.

## Problem

The Week page shows the week but cannot change it. The owner plans on a phone on a
Sunday. He wants to fix one piece or one day without the whole week moving, and to ask
for a full redo when the plan is plainly wrong. #563's criteria:

- Per day: change the occasion or bike (a per-date override), pin or unpin, Swap a
  piece (no model call), and the per-piece answers (S7).
- An answer or an override re-plans that day by rules at once. Other days move only
  when the change breaks a repeat rule for them.
- A full redo, for one day or for the week, goes on the queue. The current plan stays
  on screen, marked as being re-planned. Pinned days are kept. The new plan shows what
  changed.
- When the baseline has not run or has failed, the page offers Plan my week, which
  queues it.
- When the model quota blocks a redo, the page says so and says when the queue next
  runs.
- Browser tests of a phone-width review: swap, pin, override and redo.

Three things in the current backend stand in the way. They are covered under
Architecture decision.

1. **Every day route except feedback is today-only.** `POST /plan` (`:1348`) and
   `GET /candidates` (`:1891`) both start with `day = today()`. Today's Swap is
   client-only: `swapTile` (`lib/closet.js:502`) changes the lead on screen and nothing
   is stored. `POST /plan` also calls the model, and its Not this writes an `outfits` row
   dated `day`.
2. **`POST /week/plan` replaces every unpinned day.** `make_week` (`:1504`) plans each
   projected day again with rule picks (`use_model=False`) and stores it, so the queue
   marks it `waiting`. A call that should touch one day, or should only fill gaps, throws
   away the model-ranked plans of the whole span. Nothing checks the later days, which
   may now repeat the changed day.
3. **A redo through `make_week` swaps the plan for rule picks at once.** That breaks
   "the current plan stays on screen marked as being re-planned". When the model then
   cannot answer, the owner is left with template picks in place of a plan he had.

## Scope

**In**

- **Backend**
  - `POST /week/plan` gains `mode`: `replace` (the default, today's behaviour), `fill`
    or `redo`. It also gains the follow-on check and answers `moved` and `queued`.
  - `GET /candidates` gains `day`.
  - A new route, `POST /plans/{day}/swap`, stores a swap.
  - The feedback horizon goes up to 14 days.
  - `GET /week` gains `usual`, `edit_until` and `plan_budget`.
  - Try now with a target runs the follow-on check and answers `moved`.
- **Per-day controls in an open day**, for days from today to `edit_until` that are not
  worn:
  - occasion chips, a Bike toggle and "Back to the usual Wednesday";
  - Pin this day / Unpin;
  - Redo this day;
  - per piece, Swap and the four answers. On a day other than today, Not today reads
    "Not this day".
- **Plan this day** on a day with no plan.
- **The week**:
  - Redo the week, with an inline confirm;
  - Plan my week, shown while a day from today on has no plan or an out-of-date plan;
  - the refused redo: the plan stays on screen, marked waiting, with the reason and the
    queue's next run.
- **What changed**:
  - one status line under the acted-on day, or under the header for a week action,
    with Undo where the action allows it;
  - "in for the ..." under each changed piece;
  - "Saturday moved too" for days moved by the follow-on check.
- Copy goes in `adminCopy.closetWeek`. Vitest, backend tests, and admin browser tests at
  phone width.

**Out**

- A quick model call for a tweak (S21). Answers, overrides and Swap use rule picks only.
- What-if (#564). Its seams are listed under Decisions.
- The weekly baseline job and `profile.plan_day` (#560). So is the "did not run last
  night" wording, which needs `plan.last_run` for the baseline. #563 triggers Plan my
  week from the rows themselves.
- Re-planning on a forecast change and the pin drift note (#561).
- Build around and the outfit-level Not this on the Week page. Build around is a
  moment's lock, so it is not stored (`:1413`), and Not this writes today's history.
  Both stay on Today.
- Undo for Wore this, Redo this day, Redo the week and Plan my week (see Decisions).
- An automatic cascade of Never for an occasion to the other days of that occasion
  (CHOSEN.md). They are labelled out of date and change on the next week plan.
- Fixing the drain's spend on rows that are not the day's effective row (Open question 2).

## Solution

```mermaid
flowchart TD
  subgraph Tweaks["Tweaks: rule picks, no model"]
    ans["Answer on a piece"] --> fb["POST /feedback {day}"]
    fb --> unpin{"day pinned?"}
    unpin -->|yes| pinoff["POST /plans/{day}/pin {pinned:false}<br/>(an answer unpins, CHOSEN.md)"]
    unpin -->|no| rep
    pinoff --> rep["POST /week/plan {start:day, days:1}<br/>mode replace"]
    ov["Occasion / Bike / Back to usual"] --> put["PUT or DELETE /days/{day}"]
    put --> fill1["POST /week/plan {start:day, days:1, mode:fill}<br/>keeps a row already under the new key"]
    sw["Swap"] --> cand["GET /candidates?day=&slot="] --> swp["POST /plans/{day}/swap<br/>stores the tile, pins the day"]
  end
  subgraph Engine["make_week(start, days, mode)"]
    rep --> mk
    fill1 --> mk
    mk["plan the span by the mode's table"] --> follow["follow_on: later days of the week<br/>that now repeat a changed day"]
    swp --> follow
    follow --> resp["{days, moved, queued}"]
  end
  subgraph Redo["Plan and Redo: the model, through the queue"]
    redo["Redo this day / Redo the week / Plan my week / Plan this day"] --> wp["POST /week/plan mode redo or fill<br/>redo keeps the plan, marks it waiting"]
    wp --> loop{"for each queued day,<br/>at most plan_budget calls"}
    loop --> tn["POST /plans/queue/run {day, occasion, bike}"]
    tn -->|ranked| next["follow_on, then the next day"]
    tn -->|"outage, 409, budget spent"| stop["stop: the rest wait,<br/>'next runs tonight at about 5:17 PM'"]
  end
  resp --> reread["GET /week?day= (re-read)"]
  next --> reread
  stop --> reread
  reread --> diff["weekChanges(before, after):<br/>status line, 'in for the ...', moved days, Undo"]
```

Every write is followed by one `GET /week` re-read, which is the page's only source of
truth (#562's seam, "#563 re-reads with it after each edit"). The client compares the
week before and after (`weekChanges`) to say what changed. The server's `moved` and
`queued` say why other days changed and which days to send to the model.

### `make_week` by mode

A row is **valid** when it exists and is not stale (`read_row`'s `inactive` or
`turned_down` test). "Rules" means `plan_reserved(..., use_model=False)` with the
projection, stored through `store()`, so the queue marks it `waiting`.

| Day's row | `fill` | `replace` (default, unchanged) | `redo` |
|---|---|---|---|
| none | rules | rules | rules |
| stale (projected) | rules | rules | rules |
| projected, valid | **kept** | rules | **kept as it is, re-queued**: `queue_state` `waiting`, `queue_attempts` 0, `queue_note` null |
| pinned, valid | kept, repeat notes rewritten | kept, repeat notes rewritten | kept, repeat notes rewritten |
| pinned, names an inactive piece | unpinned, rules, `UNPINNED_NOTE` | unpinned, rules, `UNPINNED_NOTE` | unpinned, rules, `UNPINNED_NOTE` |
| worn | kept | kept | kept |

`queued` lists the days that are now waiting because of this call: every day planned by
rules, plus every re-queued day in `redo`. A kept projected row counts in the projection
exactly as a planned one does today.

### The follow-on check

`follow_on(session, profile, changed, through)` runs after every `make_week` call and
after a swap. It also runs after a Try now that ranked its target.

- `changed` is the set of days whose lead changed in this call.
- It walks the days after the call's last day, up to `through` = the Saturday of the
  start's week (`week_span(start) + 6`). Only days from today on are walked.
- **A projected, valid day** is moved when it now breaks a repeat rule against a
  **changed** day. The rule is `_repeat_notes`' test: the same top within
  `repeat_top_days`, or the same outfit within `repeat_outfit_weeks`. A moved day is
  planned again by rules, with the projection of the days before it, and then joins
  `changed`, so the walk carries the change forward.
- **A pinned day** is never moved. Its repeat notes are rewritten, as `make_week`
  already does for a kept pin.
- **A day that conflicts only with an unchanged day** is not moved. The picker allowed
  that repeat (a short pool), and the follow-on check exists to undo the effect of *this*
  change, not to re-plan the week.
- **A stale later day** is not moved. That is the CHOSEN.md rule that a never answer
  does not cascade. The later day stays labelled out of date, and Plan my week (`fill`)
  fixes it.

### Response changes

```text
POST /api/closet/week/plan {start, days, mode?: "replace"|"fill"|"redo"}
200 {
  "days":   [WeekDayOut ...],          # the span, as today
  "moved":  ["2026-12-05"],            # later days the follow-on check re-planned
  "queued": ["2026-12-02", ...]        # days now waiting because of this call
}
409 "Planning is already running" (job_lock), 422 outside today..+14 (unchanged)

GET /api/closet/candidates?slot=top&occasion=office&bike=true&day=2026-12-02
  day: today..today+14, default today (422 outside). That day's weather, feedback,
  wears, and the projection of the planned days before it.

POST /api/closet/plans/{day}/swap {slot, garment_id}
200 {day, occasion, bike, state: "pinned"|..., plan: {...body}, moved: [date]}
404 no plan for that day · 409 worn · 409 job_lock busy
422 day outside today..+14 · garment not active · category is not slot
    · the plan's lead has no such slot · the piece is turned down for that day and occasion

POST /api/closet/plans/queue/run {day, occasion, bike}
200 {ranked, struck, failed, waiting, moved: [date]}   # moved only with a body

GET /api/closet/week?day=
  + "edit_until": "2026-12-13"              # today + OVERRIDE_DAYS_AHEAD
  + "plan_budget": 4                        # profile.plan_budget
  + per day "usual": {"occasion": "office", "bike": true}   # defaults_for(profile, day)

POST /api/closet/feedback  # day: today..today+14 (was +7)
```

### A stored swap

`POST /plans/{day}/swap` reads the day's effective row. It puts a server-built tile
(`_tile(slot, piece, day, bike, photos, rows)`, so a client never supplies tile data) in
place of the lead's garment in that slot, and then records the swap in the body:

- `lead.swaps[slot]` holds the garment the plan had first. Swapping back to that garment
  deletes the entry.
- `lead.swapped` is `true` while `swaps` is not empty. Today's provenance already reads
  it (`AdminClosetToday.jsx:97`).
- The reason gets the same "(you swapped the top)" suffix as `swapTile`, and loses it
  when the swap is undone.
- `notes` is rewritten with `_repeat_notes` against the earlier days.

The route then **pins the day** and runs `follow_on` from that day. It leaves the queue
fields as they were: a pinned row reads as not queued and is never drained, so an Undo
that unpins puts the row back exactly as it was.

## Architecture decision

**Question 1: how do the week's edits reach a future day?**

| Option | What it is | For | Against |
|---|---|---|---|
| **A. Day-aware week routes (chosen)** | Rule re-plans go through `POST /week/plan` with a `mode`, one day at a time. `GET /candidates` takes `day`. A new swap route stores the swap. Feedback already takes `day`. | One engine (`make_week`) plans every future day, so the projection, look-ahead, pins and queue rules hold for every edit. No model for tweaks (S21 is out). `/plan` and Today are untouched. The CHOSEN.md call for Redo this day (`POST /week/plan {start: day, days: 1}`) is the same route. | An answer takes two or three requests, not one, and a failure between them leaves a saved answer with an out-of-date day. The page says so, and the row's stale line and Redo this day recover it. Swap is one new route. |
| B. Add `day` to `POST /plan` | Re-plan any day through Today's route. | One route for Today and the week. | It calls the model (S21 is out of scope). Its Not this writes an `outfits` row dated that day, the history #562 ruled out for a future day. It plans without the week projection or look-ahead (`:1404`), so a Tuesday edit could repeat Monday. Rejected. |
| C. One "edit a day" route | A single `POST /week/days/{day}` taking an answer, an override or a swap, re-planning in one transaction. | Atomic. One round trip. | It duplicates the feedback, override and pin routes' validation. It folds three undo paths into one body. It is a fourth way to write a plan row (the 2026-11-29 lesson). Rejected, but it is the nearest alternative if two-step failures prove common. |
| D. Client-side swap, as on Today | Keep Swap on screen only. | No new route. | A future day's swap would vanish on re-read, and Wore this only stores it for today. Rejected. |

**Question 2: what do Plan my week and Redo call, and what happens to model-ranked days?**

| Option | What it is | For | Against |
|---|---|---|---|
| **A. `fill` keeps valid days, `redo` re-queues in place (chosen)** | Plan my week is `mode: fill`, so model-ranked and rule-picked days with a valid plan are kept. Redo is `mode: redo`: the plan stays and is marked waiting. Either way the client then spends up to `plan_budget` Try now calls, one per queued day, in day order. | It meets "current plan stays on screen marked as being re-planned" to the letter. When the model fails, the owner keeps what he had (the refused redo). A failed row gets a fresh three strikes. Model-ranked days are kept unless the owner asks for a redo, and the confirm says how many of them a redo replaces. | It adds a new row combination: a model-ranked body that is `waiting`. It also adds a new transition: an explicit `failed` → `waiting`. Both are checked against every writer in the table below. A week redo takes up to `plan_budget` calls of 10 to 30 s each, and the rest wait for tonight. |
| B. `replace` for Redo (today's `make_week`) | Rule picks now, the queue later. | No new mode. | The current plan disappears at once. If the quota is spent, the owner ends up with template picks in place of a model plan. Rejected. |
| C. A server-side loop | One request drains the whole week. | One round trip. | Seven model calls in one request run for minutes on a free-tier API, under `job_lock` the whole time. The page cannot show progress, and leaving the page cannot stop it. Rejected. |
| D. Queue only, no Try now | Mark the days waiting and let tonight's drain do it. | Simplest. | Today's row is never drained at night ("today's rows are spent"). A Sunday-evening redo, after the 5:17 PM run, waits a full day. With a budget of 4, a 7-day redo takes two nights. Rejected. |

**Chosen: A and A.** What they give up:

- **An answer is not atomic.** The page orders the calls as feedback → unpin → plan.
  When a later call fails, it says "Saved. Wednesday could not be planned again: <why>.",
  and Undo removes the answer. The row also shows its stale line.
- **Swap pins the day.** A hand choice is protected from the nightly chip step
  (`store(auto=True)`), the drain and Redo by the one mechanism every writer already
  respects. CHOSEN.md's "a Swap keeps the pin" holds: a pinned day stays pinned. The
  status line says the day is pinned now, and Undo unpins it again when it was not
  pinned before.
- **`replace` stays the default**, so `test_closet_week.py` and #560 see no change. The
  Redo call is CHOSEN.md's route and span, `{start: day, days: 1}`, plus
  `mode: "redo"`.

### Every writer of `outfit_plans`, per state (the 2026-11-29 lesson)

New in #563: (1) a pinned row whose lead carries `swaps`/`swapped`; (2) a model-ranked
body that is `waiting` (`redo`); (3) `failed` → `waiting` by an explicit `redo`; (4) the
follow-on check, a writer of later rows.

| Writer | projected | pinned (incl. swapped) | worn | waiting model body (redo) |
|---|---|---|---|---|
| `store()` explicit (`POST /plan`, `make_week` rules, follow-on) | replaced, queued | reset to projected, replaced (a swap is lost: an explicit re-plan) | body replaced, `worn_garments` kept | replaced by rules; strikes kept |
| `store(auto=True)` (nightly chips, drain) | replaced | **skipped** | skipped | replaced by the model's answer, queue cleared |
| `make_week` `fill` | kept if valid | kept, notes rewritten | kept | kept |
| `make_week` `replace` | rules | kept, notes rewritten | kept | rules |
| `make_week` `redo` | re-queued in place | kept, notes rewritten | kept | re-queued (strikes reset) |
| `follow_on` | moved only if it repeats a changed day | notes only | untouched | moved only if it repeats a changed day |
| `_drain` | ranks when waiting | never drained | never drained | ranks it (the redo) |
| `GET /today` | re-plans when stale | served as is; unpinned and re-planned only when inactive | served | served, Today shows its waiting line |
| `PUT`/`DELETE /days/{day}` | old-key row left | old-key row unpinned (`unpinned: true`) | 409 | old-key row left waiting (Open question 2) |
| `POST /plans/{day}/pin` | → pinned | → projected; a swapped body is now replaceable (the line says so) | 409 | → pinned, reads not queued |
| `POST /plans/{day}/swap` (new) | tile in, **pinned** | tile in, stays pinned | 409 | tile in, pinned |
| `POST /wore` | → worn | → worn | stays worn | → worn |

**Sources:** `backend/closet_today_routes.py` `replan` `:1348`, `make_week` `:1504`,
`_repeat_notes` `:1451`, `_drain` `:1696`, `run_queue` `:1839`, `plan_week` `:1853`,
`pin_plan` `:1867`, `candidates` `:1891`, `add_feedback` `:1941`, `store` `:968`,
`read_row` `:1107`, `_set_override` `:2089`, `_plan_tomorrow` `:2349`;
`frontend/src/lib/closet.js` `swapTile` `:502`; `components/SwapSheet.jsx:89`;
`docs/learnings.md` 2026-11-29 (all four); `backend/CLAUDE.md` Closet → Week plans,
Planning queue, Piece feedback; CHOSEN.md.

## Decisions

- **Tweaks are rule picks; Plan and Redo ask the model now (my call).** Answers,
  overrides and Swap never call the model (S21 is out). Redo this day, Redo the week,
  Plan my week and Plan this day queue their days and then spend Try now calls on them.
  That is the line #563 draws: "a full redo goes on the queue".
- **The Try now loop is capped at `plan_budget` calls per press (my call).**
  `plan_budget` is the owner's own number for how many calls planning may spend in a
  night (default 4). The loop runs in day order and stops at the first sign that the
  model cannot answer:
  - an outage or a missing model, read the way `_drain` reads it: no ranking, no strike,
    and the target still `waiting` on re-read;
  - a 409;
  - the end of the budget;
  - leaving the page (`AbortController`).

  The days left wait for tonight, and the line says how many. A struck answer (an
  unusable reply) does not stop the loop. The line says "Thursday's answer could not be
  used (1 of 3 tries). It stays waiting." With `plan_budget` 0, no call is made and the
  line says the budget is 0 in Profile.
- **The refused redo keeps the plan on screen (my call, from the brief).**
  - With `redo`, the stored plans are untouched until the model answers. When the model
    cannot answer, the rows read "Waiting to be planned again: <cause>. This plan stays
    until the model answers." `<cause>` is `queue_note`, which holds the cause only, so
    the UI adds the prefix once (the 2026-11-29 lesson).
  - The page line ends with the next run from `nextRunAt('nightly')` (CHOSEN.md, 00:17
    UTC, shown in Denver time): "The queue next runs tonight at about 5:17 PM."
  - A waiting **today** says instead that tonight's run starts from tomorrow, and points
    to Redo this day later or Try now on Today.
  - The waiting combinations are told apart from the row: a model-ranked body that is
    `waiting` reads "Waiting to be planned again". A rule-pick body reads #562's
    "Waiting for the model".
- **An answer on a pinned day unpins it; a Swap keeps the pin and pins an unpinned day
  (CHOSEN.md, plus my call on pinning).** The answer flow is
  `POST /feedback {day}` → `POST /plans/{day}/pin {pinned: false}` when pinned →
  `POST /week/plan {start: day, days: 1}` (`replace`).
- **An override plans with `fill`, not `replace` (my call).** A row may already sit
  under the new key: tomorrow's nightly chip rows exist for every occasion in the
  profile's week, and the previous override's row is still there. `fill` keeps such a
  row, model-ranked plans included, and plans only when there is none or it is stale.
  "Back to the usual Wednesday" is `DELETE /days/{day}`. A change that sets a field to
  its `usual` value sends that field as null, so the override never pins the pattern.
- **Never for an occasion does not cascade (CHOSEN.md).** Only the answered day is
  re-planned. The re-read then shows the other days of that occasion that name the piece
  as stale (`turned_down`), and the status line names them: "Thursday also has it for
  Office: marked out of date. Plan my week changes it." Plan my week (`fill`) re-plans
  stale days. The stale line's copy becomes "a piece in it was turned down for this day
  or this occasion", because #562's wording assumed a day answer.
- **The follow-on check stays within the week shown (my call).** It walks to the
  Saturday of the start's week, so a Saturday change cannot move next Sunday. The repeat
  window (up to 28 days) could reach further. Next week is checked when it is planned.
  The page shows one week, and a change the owner cannot see would be a surprise.
- **One edit horizon: today to `today + 14` (my call).** `FEEDBACK_DAYS_AHEAD` goes from
  7 to 14 to match `OVERRIDE_DAYS_AHEAD`, and `GET /week` answers `edit_until`. The week
  holding `?day=+14` can reach +20, and its days past `edit_until` stay read only, with
  "Too far ahead to change yet." Past days and worn days are read only (#562), and a worn
  day says "Worn. A worn day is not changed." CHOSEN.md's "Not this day = `not_today`
  for that date" relied on the +7 window, and 14 keeps that rule for the whole editable
  span.
- **Undo, wherever the action allows it (my call, per "An instantly saved change").**
  Undo posts the previous state back through the same routes. Days moved by the
  follow-on check stay moved, and the Undo line says so ("Undone. Saturday stays as
  re-planned.").

  | Action | Undo does | Not restored |
  |---|---|---|
  | Pin / Unpin | the pin route with the old value | – |
  | Occasion, Bike, Back to usual | `PUT` the old override (or `DELETE` when there was none), then re-pin when the change unpinned the old row. The old key's row is still stored, so the old plan returns. | moved days |
  | Swap | swap the old garment back (`swaps` entry removed), then unpin when the day was not pinned before | moved days |
  | An answer | `DELETE /feedback/{id}`, then `POST /week/plan {start: day, days: 1}`. This is Today's pattern: delete and plan again. | the pin, and a model-ranked plan. The line says "planned again by rules" and, when it was pinned, "pin it again if you like it". |
  | Repeat answer (200) | no Undo (Today's rule) | – |
  | Redo, Plan, Wore this | no Undo. Redo the week has an inline confirm instead. Redo this day and Plan this day have none: the plan stays on screen until the model answers. | – |

- **Plan my week shows on the rows, not on `plan.last_run` (my call).** The banner shows
  when any day from today to the week's end (within `edit_until`) has no plan or a stale
  one: "2 days are not planned yet." / "Thursday's plan is out of date." It is a plain
  button in the banner. It becomes `EmptyState`'s action when the whole week is empty.
  #560 adds the "The weekly plan did not run last night" sentence from `plan.last_run`.
  The page still never writes on open (#562).
- **Plan this day replaces "Plan it on Today" (my call).** A not-planned row's actions
  slot gets Plan this day (`fill` for that day, then one Try now), on today too, as
  #562's Decisions foresaw.
- **Redo the week covers today through the week's last editable day (my call).** It
  sends `start = max(week start, today)` and `days` up to Saturday or `edit_until`. The
  confirm counts the days it would redo and how many of them the model ranked: "5 days
  will be planned again by the model, 3 of them already ranked by it. Wednesday is
  pinned and kept. The current plan stays on screen until the new one is ready. This
  cannot be undone." Its two buttons are "Redo 5 days" and "Keep this plan", and focus
  goes to Keep this plan. It is disabled when no projected day is left.
- **Redo this day is disabled on a pinned day**, with "Pinned days are kept by a redo"
  (as in the mockup). It is hidden on worn and past days.
- **Swap uses Today's `SwapSheet` with a `day` prop (my call).** The sheet passes
  `day` to `/candidates` and titles itself with the day ("Top, Wednesday. In place of
  the ..."). On the Week page `onChoose` posts the swap. Today passes no `day` and is
  unchanged. `/candidates?day=` ranks against the projection of the planned days before
  it, so a top used Tuesday ranks lower for Wednesday, as `make_week` would rank it.
- **`OutfitRows` on the week: Swap without Build around (my call).** There is a new
  prop, `canLock` (default `true`). The week passes `canLock={false}` with `onSwap` and
  `answers`. A transient piece never reaches a stored week row, so Save as owned does not
  arise. `readOnly` stays for past, worn and out-of-horizon days.
- **One write at a time (my call).** A page-level `busy` disables every control while a
  write or a loop runs. Tomorrow and day disclosures stay live. A second write would race
  `job_lock` and the re-read.
- **What changed is computed by the client from two reads (my call).**
  `weekChanges(before, after)` gives `{day: {slot: oldName}}` and the days that changed.
  The server's `moved` says which of those days the follow-on check moved. "in for the
  ..." is shown under a changed piece until the next action (the `inFor` slot of
  `OutfitRows`).
- **Seams for #564 (my call).**
  - The header's right slot stays a list (Tomorrow, Redo the week), so What-if is one
    more entry.
  - `?day=` remains the only URL state, so #564 can add `?view=whatif`.
  - The engine's day plan stays `plan_reserved(..., use_model=False)`, which #564 can
    call with a typed weather and `store` never called.
  - `GET /candidates?day=` shows how a day parameter is threaded through `load_pieces`,
    `read_weather` and `feedback_in_force`.
  - Nothing in #563 writes when a page opens.

## Mockup

**Chosen:** `docs/planning/mockups/2026-11-29-closet-week-page/a-ledger.html`, direction
A "Ledger, one day opens in place", in its **"#563 edit"** story mode (the `Story` chips
in the mock bar). Check the Sunday sitting, Midweek and Baseline failed scenarios with
Model calls set to Available and then to None left today, at both widths and in both
themes. CHOSEN.md (auto mode, 2026-11-29) records the pick. Its rulings bind this doc:

- An answer on a pinned day unpins it; a Swap keeps the pin.
- "Not this day" = `not_today` for that date.
- Never for an occasion re-picks other days only on the next week re-plan.
- The queue's next-run time comes from `lib/nightly.js`.
- Wore this is on today only, with no Undo.
- Redo this day = `POST /week/plan {start: day, days: 1}`.

**Where this doc departs from the mockup:**

- The mockup's Plan my week says "One model call for the week". The real queue makes one
  call per day, so the line is "Rule picks now; the model ranks up to 4 days now and the
  rest tonight."
- The mockup's next run reads 5:15 pm. The page uses `nextRunAt` (5:17 PM in winter).
- The mockup's Swap does not pin. This doc's does (Decisions), and its line adds
  "Wednesday is pinned now."
- The mockup's never answer moves the other days of that occasion. CHOSEN.md overrules
  that.
- The mockup's Undo restores every day. Here Undo restores the acted-on day, and moved
  days stay moved.

## Screens and states

All words go in `adminCopy.closetWeek` (`edit` sub-key). The words below are the
defaults. The writing step may tune them, but not their meaning.

**An open, editable day** (today to `edit_until`, not worn). Between the notes and the
outfit rows (the mockup's `controls`):

- **Occasion and getting there**, with the label "Occasion and getting there, from your
  usual week" or "..., changed for this day (usually Office, by bike)":
  - an occasion chip row (`role="group"`, `aria-label` "Occasion for Wednesday",
    `aria-pressed`, sideways scroll on a phone);
  - a Bike chip (`aria-pressed`);
  - "Back to the usual Wednesday" (ghost) while an override is set.
- **Pin this day** / **Unpin** (`aria-pressed`), and **Redo this day** (ghost; disabled
  with "Pinned days are kept by a redo." when pinned).
- **Per piece** (the `OutfitRows` row): Swap. The answers group reads "Turn down the
  <name>": Not today / Not this day · Never for <Occasion> · Too cold · Too warm. Each
  answer's accessible name ends with the piece's name.

**Status lines** (one visible line under the acted-on day; the page keeps one
always-mounted `role="status"` that mirrors it; Undo sits beside it and is described by
it). Examples, with `N`, names and days filled in:

| Action | Line |
|---|---|
| Pin | "Pinned Wednesday. A redo keeps it." · Undo |
| Unpin | "Unpinned Wednesday. A redo can change it." · Undo (if swapped: "...A redo or the model can change it, swap included.") |
| Occasion or Bike | "Wednesday is now Date. 3 pieces changed." / "Wednesday is back on the usual week: Office, by bike. The same pieces still fit." + " Wednesday was unpinned." when PUT said `unpinned` + moved days · Undo |
| Swap | "Swapped the top on Wednesday: <new> in for the <old>. Wednesday is pinned now." + moved days · Undo |
| Answer | `describeChange`'s text with the day: "Swapped the top on Wednesday: you said not this day." / "No other top fits Wednesday: you said too warm." + " Wednesday was unpinned." + never's stale days + moved days · Undo |
| Answer saved, re-plan failed | "Saved. Wednesday could not be planned again: <server words>." · Undo |
| Undo | "Undone." + " Saturday stays as re-planned." when days moved |
| Redo this day, running | "Planning Wednesday again. Its current plan stays on screen until the new one is ready." (the row's note: "Being planned again…") |
| Redo this day, done | "Redone. 2 pieces changed on Wednesday." / "Redone. The model kept Wednesday as it was." + moved days |
| Redo refused | "Not redone: <cause>. The plan stays on screen, marked waiting. The queue next runs tonight at about 5:17 PM." |
| Refused by `job_lock` | "Planning is already running. Try again in a few minutes." (the server's 409 words, as is) |

**Moved days.** The suffix reads " Saturday moved too, so it does not repeat
Wednesday." (" Friday and Saturday moved too, ..."). Each moved row also shows "Moved
so it does not repeat Wednesday." in its notes until the next action, and its changed
pieces carry "in for the ...".

**Header actions** (`AdminPageHeader` right slot): Tomorrow (#562), then **Redo the
week** (plain). The inline confirm opens under the header as `role="group"` with
`aria-label` "Redo the week". It holds the count sentence (Decisions) and the buttons
"Redo 5 days" (primary within the confirm) and "Keep this plan". Escape and Keep this
plan close it, and focus returns to Redo the week.

**The week loop's line** (under the header):

- Running: "Planning 5 days again: 2 done. The current plan stays on screen until each
  is ready."
- Done: "Redone. 4 of 5 days changed, 9 pieces in all. Wednesday is pinned and was
  kept."
- Partly done: "...Friday and Saturday wait for the queue, which next runs tonight at
  about 5:17 PM."
- Refused at the first call: the redo-refused line, for the week.

**Plan my week banner** (a `Card` above the ledger): "2 days are not planned yet." and/or
"Thursday's plan is out of date." · **Plan my week** · "Rule picks now. The model ranks
up to 4 days now and the rest tonight." Done: "Planned 2 days. 1 ranked by the model; 1
waits for tonight." The **empty week** keeps #562's `EmptyState`. Its description becomes
"Plan my week fills it with rule picks now, and the model ranks them.", and its action
becomes Plan my week.

**A not-planned day, open:** "Not planned yet." · **Plan this day**.

**Read-only days:** past days as in #562; worn days add "Worn. A worn day is not
changed."; days past `edit_until` add "Too far ahead to change yet."

**Busy:** every write control is `disabled` while a write or a loop runs, and the row
being planned shows "Being planned again…". A loop survives a re-render. Leaving the page
aborts it and leaves the remaining days waiting.

**Errors:** a refused write puts the server's words in the page's `role="alert"` line
(Today's rule for answers) and leaves the controls as they were. The exception is a
failure in the second or third step of a tweak, which is the "Saved. ... could not be
planned again" line. A failed re-read after a successful write says "Saved. The week
could not be read again." and offers Reload.

## Responsive, theme and accessibility

- **Widths:** 320, 390, 1280 and 1440 (the admin suite's four).
  - The controls stack at 700px and below (the container query #562 uses).
  - The occasion chip row scrolls sideways inside its own wrapper, never the page.
  - The answers wrap under the piece on a phone, as on Today (`ROW_FB`).
  - The confirm's buttons wrap.
  - Every control is 44px tall on a phone: chips, Bike, Pin, Redo, Swap, the answers,
    Undo, the confirm's buttons and Plan my week.
- **Theme:** tokens only (`closetClasses.js`, the chip and button helpers). No new
  colour, and the garment swatches stay the one raw colour. The status line is
  `--text-2`. The refused line uses the `--warn-text` role (the 2026-11-20 lesson: a
  design colour is not a text colour, so measure it in its role). Check dark and light.
- **Keyboard:**
  - The order inside a day is the chips, Bike, Back to usual, Pin, Redo, then each
    piece's Swap and answers.
  - After a write, focus moves to Undo, or to the status line (`tabindex="-1"`) when
    there is no Undo.
  - The Swap sheet traps focus, closes on Escape and returns focus to its Swap button
    (the existing `Sheet`).
  - The confirm moves focus to Keep this plan.
  - Focus rings paint on every new control (the `unringed` check).
- **Screen reader:**
  - Chips, Bike and Pin carry `aria-pressed`.
  - Each answer's name carries the piece's name, and each Swap's carries the piece and
    the day.
  - The page's single always-mounted `role="status"` announces each result. Undo has
    `aria-describedby` pointing at the line.
  - The loop's progress is announced at the start and at the end only, not on every
    day.
- **One primary per view:** Wore this in today's open row, and the confirm's "Redo N
  days" while the confirm is open. Plan my week is primary only as the `EmptyState`
  action.

## Sources

- Issues #563, #564, #562, #560, #561, #425; epic #539.
- `docs/planning/mockups/2026-11-29-closet-week-page/` (gitignored): `a-ledger.html`
  (`#563 edit`: `controls`, `pieceRows`, `override`, `swap`, `feedback`, `cascade`,
  `redo`, `pageHead`), `CHOSEN.md`.
- `docs/planning/2026-11-29-closet-week-page-read-design.md` (Outcome, Controller
  rulings, seams), `2026-11-29-closet-week-engine-design.md`,
  `2026-11-29-closet-today-feedback-funnel-design.md`, `2026-11-20-closet-picker-week-design.md`.
- `backend/CLAUDE.md` → Closet: Piece feedback, Week plans, Planning queue.
  `frontend/CLAUDE.md` → Closet Week.
- `backend/closet_today_routes.py` (lines under Architecture decision);
  `backend/closet_schemas.py` `QueueRunOut` `:311`, `NightlyQueueOut` `:320`;
  `backend/tests/test_closet_response_models.py:66` (`seen == 40`).
- `frontend/src/pages/AdminClosetToday.jsx` (`answerPiece` `:706`, `undoAnswer` `:766`,
  `swapped` `:894`), `pages/AdminClosetWeek.jsx`, `components/WeekDayRow.jsx` (`actions`
  slot `:183`), `components/WeekDayDetails.jsx:161`, `components/OutfitRows.jsx`,
  `components/SwapSheet.jsx`, `lib/closetFeedback.js` (`answerKinds`, `feedbackBody`,
  `describeChange`, `undoText`), `lib/closetWeek.js` (`queueLine`, `staleLine`),
  `lib/nightly.js` `nextRunAt` `:167`.
- `docs/design-system.md` → "An instantly saved change", "A collapsed panel".
- `docs/learnings.md` 2026-11-29 (four entries), 2026-11-17 "A test fake must copy the
  server", 2026-11-18 "Briefs name every CI gate", 2026-11-24 (changelog baselines).
- `scripts/smoke.sh:655-688`.
- WAI-ARIA APG: Button (toggle, `aria-pressed`)
  <https://www.w3.org/WAI/ARIA/apg/patterns/button/>; Dialog (modal)
  <https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/>.

## Open questions

1. **A quota spent earlier the same Pacific day is still spent at 5:17 PM Denver.**
   `llm.py` skips a model until midnight Pacific (`:188`), and the nightly run is at
   00:17 UTC, before that reset. The line "next runs tonight at about 5:17 PM" is true
   about the run but may not mean an answer. The chain can fall through to another
   model, so it is not always false. Recommendation: keep CHOSEN.md's wording and add
   nothing until a real night shows it.
2. **The drain spends calls on rows that are not the day's effective row.** An override
   (and its Undo) leaves a `waiting` row under the old key, and `_drain` ranks every
   waiting projected row. #557 and #558 already allowed this, and #563 makes it more
   frequent. Recommendation: a follow-up issue for `_drain` to skip a row whose key is
   not `effective()`'s, except Try now's target. It is not done here because it changes
   the nightly path.
3. **The loop holds the page for up to `plan_budget` × 30 s.** That is two minutes at the
   default. If it feels long, the alternative is one call now and the rest tonight.
   Recommendation: ship the loop, since its progress line and the abort on leaving keep
   it honest.
4. **Swap pins.** If Joey would rather a swap stay unpinned, the cost is a new rule in
   two automatic writers (skip a projected row whose `lead.swapped`). Recommendation:
   keep the pin.

## Smoke check

`scripts/smoke.sh` pins the Closet's API routes as 401 when signed out, the deep links
as 200 and the `noindex` heads (`:655-688`). This PR changes no page route, title or
header. It adds one new route and one check (Task 2):

- `POST /api/closet/plans/2026-01-01/swap unauthenticated` → 401 (a `curl -X POST`, like
  the jobs checks).

`GET /api/closet/week` and `GET /api/closet/candidates` keep their 401 checks.
`render.yaml` is not changed.

## Plan

Batches (agents.md: two at once, disjoint by file):

- Tasks 1 and 2 **in sequence**, since both edit `closet_today_routes.py`.
- Then **Task 3 and the start of Task 4 in parallel**: 3 owns `lib/closetWeekEdit.js`,
  and 4 owns `OutfitRows`/`SwapSheet`.
- Then 4, 5 and 6 **in sequence**, since they share `AdminClosetWeek.jsx`,
  `adminCopy.js` and `closetClasses.js`.
- Then 7.

All Sonnet. Line numbers are from `bf2e252a`. Every brief names every CI gate:

- frontend: `npm run lint`, `npm run format:check`, the build and `npm test`;
- backend: `ruff`, `pip-audit` and the targeted `pytest`;
- the pinned route count in `test_closet_response_models.py`.

No agent claims green before reading CI.

### Task 1: Backend: `make_week` modes and the follow-on check

- **Do:**
  - `WeekIn` gains `mode: Literal["replace", "fill", "redo"] = "replace"`. `WeekOut`
    gains `moved: list[date]` and `queued: list[date]`.
  - `make_week(session, start, days, mode="replace")` follows the mode table under
    Solution, with "valid" meaning `read_row`'s `stale is None`. In `redo`, a projected
    valid row keeps its body. Set `queue_state=WAITING`, `queue_attempts=0` and
    `queue_note=None` on it, commit it, and leave `planned_at` unchanged.
  - Add `follow_on(session, profile, changed, through)`. It reuses `_body_day` and
    `_repeat_notes`' tests against `changed` only, plans a moved day with
    `plan_reserved(..., projected=<days before it>, use_model=False)` and `store()`, and
    returns the moved days. `make_week` calls it with the days whose lead changed and
    `through = week_span(start) + 6`.
  - `plan_week` returns `{days, moved, queued}`. Update the docstrings and the module
    docstring.
- **Acceptance (each test seen failing first):**
  - `replace` output is unchanged for every existing `test_closet_week.py` case. A
    default call answers `moved`/`queued` too.
  - `fill`: a model-ranked projected day keeps its body, `ranked_by` and queue fields
    byte for byte. A day with no row and a `turned_down` stale day are planned (waiting)
    and listed in `queued`.
  - `redo`: a model-ranked day keeps its body and reads `waiting`, attempts 0. A
    `failed` day becomes `waiting` with 0 strikes. A pinned day is kept. A worn day is
    untouched. No provider is built (`provider_factory=boom`).
  - Follow-on:
    - Re-planning Wednesday onto Friday's top (inside `repeat_top_days`) moves Friday,
      and only Friday. `moved == [Friday]`.
    - A pinned Friday is not moved, and its notes say "Repeats the top from Wednesday".
    - A Saturday conflicting only with an unchanged Thursday is not moved.
    - A stale Saturday is not moved.
    - A conflict in next week's Sunday is not moved (`through`).
  - Every state in the writer table is exercised for `fill`, `replace` and `redo`.
- **Files:** `backend/closet_today_routes.py`, `backend/tests/test_closet_week.py`,
  `backend/tests/test_closet_week_edit.py` (new).
- **Tests:** `cd backend && ./.venv/bin/pytest tests/test_closet_week.py
  tests/test_closet_week_edit.py tests/test_closet_plan_queue.py
  tests/test_closet_week_read.py`.

### Task 2: Backend: future-day Swap, candidates, feedback horizon, week read fields, Try now's follow-on

- **Do:**
  - `GET /candidates` gains `day: date | None`. Default today, and `_check_override_day`
    when given. It threads `day` into `load_pieces`, `read_weather(hours_for_day(day))`,
    `feedback_in_force`, the profile's `effective()`, `_tile`, and
    `with_projection(pieces, _projection_before(...))`.
  - Add `SwapIn {slot: GarmentCategory, garment_id: UUID}` and
    `SwapOut {day, occasion, bike, state, plan, moved}`. Add
    `@router.post("/plans/{day}/swap")` with the checks and body edits in Solution → A
    stored swap. It runs under `job_lock` (409 when busy), pins the row, leaves the
    queue fields as they are, and calls `follow_on` from `day`.
  - `FEEDBACK_DAYS_AHEAD = OVERRIDE_DAYS_AHEAD`. Update the comment and the
    `backend/CLAUDE.md` sentence "POST takes a `day` of today to 7 days ahead".
  - `WeekReadOut` gains `edit_until: date` and `plan_budget: int`. `WeekReadDayOut`
    gains `usual: DayOverrideOut`-shaped `{occasion, bike}` from `defaults_for`.
  - `QueueRunIn` stays the same. Add `QueueRunTargetOut(QueueRunOut)` with
    `moved: list[date]`, used by `run_queue` only, so `NightlyQueueOut` is unchanged. When
    a body names a target and the target was ranked, call `follow_on({target day},
    week_span(day) + 6)`.
  - Raise `seen == 40` to 41 in `test_closet_response_models.py`, with the comment. Pin
    the new models' keys.
  - Add the smoke check (see Smoke check).
  - Write `backend/tests/fixtures/week_edit.json`: one real response each for `fill`,
    `redo`, a swap, and a week read with `usual`/`edit_until`/`plan_budget`. Use
    synthetic names, for Task 3's fixture. Refresh `week_read.json`
    (`WRITE_WEEK_READ_FIXTURE=1`).
- **Acceptance (each seen failing first):**
  - `/candidates?day=+3` uses that day's forecast and `not_today` rows. A top in Tuesday's
    stored plan ranks below an unused one for Wednesday. `day=+15` → 422.
  - Swap:
    - Swapping in a valid piece pins the day, puts the server's tile in, sets
      `lead.swaps`/`swapped` and the reason suffix.
    - Swapping back to the original clears `swaps`, `swapped` and the suffix.
    - Errors: 404 with no row, 409 on a worn day, 409 while `job_lock` is held, and 422
      for an inactive piece, a wrong category, a slot the lead lacks and a piece turned
      down for that day.
    - The queue fields are unchanged.
    - A swap that repeats Friday's top moves an unpinned Friday (`moved`).
    - Race: with the drain holding `job_lock`, the swap answers 409 and the drain's
      answer lands.
  - Feedback with `day = today + 14` → 201, and `+15` → 422.
  - `GET /week` carries `usual` equal to the pattern for an overridden day, plus
    `edit_until = today + 14` and `plan_budget`. It still writes nothing (#562's
    snapshot test passes).
  - Try now with a target that gets ranked and now repeats a later unpinned day answers
    `moved` with that day. Without a body, the answer has no `moved` change
    (`moved == []`).
  - `GET /today` serves a pinned swapped row unchanged (an existing test is extended).
- **Files:** `backend/closet_today_routes.py`, `backend/closet_schemas.py` (if
  `QueueRunTargetOut` sits there), `backend/tests/test_closet_week_edit.py`,
  `backend/tests/test_closet_feedback.py`, `backend/tests/test_closet_plan_queue.py`,
  `backend/tests/test_closet_week_read.py`, `backend/tests/test_closet_response_models.py`,
  `backend/tests/fixtures/week_edit.json` (new), `backend/tests/fixtures/week_read.json`,
  `scripts/smoke.sh`, `backend/CLAUDE.md` (the feedback-horizon sentence only).
- **Tests:** `cd backend && ./.venv/bin/pytest tests/test_closet_week_edit.py
  tests/test_closet_feedback.py tests/test_closet_plan_queue.py
  tests/test_closet_week_read.py tests/test_closet_today.py
  tests/test_closet_response_models.py`; `bash -n scripts/smoke.sh`.

### Task 3: Frontend lib: `lib/closetWeekEdit.js`

- **Do:** a new module (`lib/closetWeek.js` stays the read helpers). Each call returns
  `{ ok, status, body }`, as `loadWeek` does.
  - `planDays(start, days, mode)`, `pinDay(day, pinned)`, `setOverride(day, entry,
    field, value)` (it builds the PUT body against `entry.usual`, sending null where the
    value equals the usual, and uses DELETE when both fields are null), `swapPiece(day,
    slot, garmentId)`, `answerPiece(day, tileId, kind, occasion)` (the `feedbackBody` of
    `lib/closetFeedback.js` gains an optional `day`), `undoAnswer(id)`, and
    `tryNow(entry)`.
  - `editable(entry, week)`: from today to `edit_until`, not worn. Gives `null`, or the
    controls it allows: pin, override, swap, answers, redo or plan.
  - `answerKindsFor(entry, today)`: `answerKinds` with "Not this day" on a day other
    than today.
  - `weekChanges(before, after)`: `{changed: {day: {slot: oldName}}, days: [day]}`.
  - `redoTargets(week)`: days from today to `min(Saturday, edit_until)` that are
    projected and not pinned, plus the counts for the confirm (how many, how many the
    model ranked, pinned kept).
  - `planBanner(week)`: the days with no plan, and the stale ones, from today on.
  - `runQueue(days, entries, budget, { signal, onStep })`: the Try now loop. It returns
    `{ranked, struck, left, stoppedBy: 'outage'|'busy'|'budget'|'aborted'|null, cause}`.
    It reads outage the way the server does: no ranking, no strike, and the target still
    waiting on re-read.
  - `statusText(action, result, { today, now })`: every line in Screens and states,
    built from `adminCopy.closetWeek.edit`, with the next run from
    `nextRunAt('nightly', now)` in Denver time. The cause gets its prefix once.
  - `queueLine` in `lib/closetWeek.js` gains the "Waiting to be planned again" variant
    for a model-ranked waiting body.
  - `src/testing/weekEditFixture.js` from `backend/tests/fixtures/week_edit.json`, with a
    vitest comparing keys.
- **Acceptance:**
  - `setOverride` sends null for a value equal to `usual`, and DELETE when both are null.
  - `answerKindsFor` labels "Not this day" on every day but today.
  - `weekChanges` finds a changed slot by id, and names the old piece.
  - `redoTargets` leaves out past, worn, pinned and out-of-horizon days, and starts no
    earlier than today.
  - `runQueue` stops at the budget, on a 409, on an outage read (the fixture's real
    quota note), and on abort. It does not stop on a strike.
  - `statusText` gives each table row's words, with the cause's prefix exactly once (a
    test using a note the backend really writes).
  - The browser's timezone never changes a day (Pacific/Auckland and America/Denver).
- **Files:** `frontend/src/lib/closetWeekEdit.js` (new),
  `frontend/src/lib/closetWeekEdit.test.js` (new), `frontend/src/lib/closetFeedback.js`
  (optional `day`), `frontend/src/lib/closetFeedback.test.js`,
  `frontend/src/lib/closetWeek.js` (`queueLine` variant and the stale copy),
  `frontend/src/lib/closetWeek.test.js`, `frontend/src/testing/weekEditFixture.js` (new),
  `frontend/src/content/adminCopy.js` (`closetWeek.edit`, lib lines only).
- **Tests:** `cd frontend && npx vitest run src/lib/closetWeekEdit.test.js
  src/lib/closetWeek.test.js src/lib/closetFeedback.test.js`.

### Task 4: Per-day controls: override, pin, Swap, answers, Redo this day, Undo

- **Do:**
  - `OutfitRows` gains `canLock` (default `true`): with `false`, Build around is not
    rendered. Update the JSDoc. `SwapSheet` gains `day`: it adds `day=` to the
    candidates query and puts the day in the title and subtitle. Today passes neither,
    so it is unchanged.
  - Add `components/WeekDayControls.jsx`: the occasion chips, Bike, Back to the usual,
    Pin/Unpin and Redo this day, with the classes in `closetClasses.js`.
  - `WeekDayDetails` uses `editable(entry, week)`:
    - editable days get `WeekDayControls`, plus `OutfitRows` with `canLock={false}`,
      `onSwap`, `answers` (the `answerKindsFor` buttons), `status` and `inFor`;
    - read-only days keep `readOnly`;
    - a not-planned day gets Plan this day in `WeekDayRow`'s `actions` slot.
  - In `AdminClosetWeek.jsx`, add the write orchestration: one `busy` and one `last`
    (`{day, text, undo, changed, moved}`). Each handler runs its calls in the Decisions
    order, then re-reads the week, then calls `weekChanges`, then `statusText`, then
    moves focus.
  - Undo per the Decisions table. The visible status line sits under the day; one
    always-mounted `role="status"` sits in the page.
- **Acceptance:**
  - Pin and Unpin post and re-read, the state word changes, and Undo toggles back.
  - Choosing Date on Wednesday PUTs `{occasion: "date", bike: null}`, then posts
    `fill` for that day. The line names the pieces changed and "was unpinned" when PUT
    said so. Undo PUTs the old override back and re-pins.
  - Swap opens the sheet with `day`. Choosing posts the swap. The line says "pinned
    now". Undo swaps back and unpins when the day was projected.
  - An answer on a pinned future day posts feedback with `day`, then unpins, then posts
    `replace`. The line says "was unpinned". Undo deletes the row and re-plans.
  - A failed third step shows "Saved. ... could not be planned again", keeping Undo.
  - Redo this day shows "Being planned again…" and calls Try now once. A ranked answer
    gives the "Redone" line with "in for the ..." under the changed pieces. An outage
    gives the refused line with tonight's time.
  - A moved day gets its note and the "moved too" suffix.
  - Controls are disabled while busy and are absent on past, worn and out-of-horizon
    days. Today's page tests pass unchanged.
- **Files:** `frontend/src/components/OutfitRows.jsx`,
  `frontend/src/components/OutfitRows.test.jsx`, `frontend/src/components/SwapSheet.jsx`,
  `frontend/src/components/WeekDayControls.jsx` (new),
  `frontend/src/components/WeekDayControls.test.jsx` (new),
  `frontend/src/components/WeekDayDetails.jsx`,
  `frontend/src/components/WeekDayDetails.test.jsx`,
  `frontend/src/components/WeekDayRow.jsx` (actions content only),
  `frontend/src/components/closetClasses.js`, `frontend/src/pages/AdminClosetWeek.jsx`,
  `frontend/src/pages/AdminClosetWeek.test.jsx`, `frontend/src/content/adminCopy.js`.
- **Tests:** `npx vitest run src/components/OutfitRows.test.jsx
  src/components/WeekDayControls.test.jsx src/components/WeekDayDetails.test.jsx
  src/pages/AdminClosetWeek.test.jsx src/pages/AdminClosetToday.test.jsx
  src/components/closetStyle.test.js`.

### Task 5: Week actions: Redo the week, Plan my week, the loop, the refused redo

- **Do:**
  - In the header slot, Redo the week with the inline confirm (`redoTargets` counts).
    On confirm, post `planDays(start, days, 'redo')`, then call `runQueue(queued, ...,
    plan_budget)` with progress through `onStep` (it re-reads the week after each call).
    The page line follows Screens and states.
  - Add the Plan my week banner (`planBanner`), and Plan my week as `EmptyState`'s
    action: `fill`, then `runQueue`.
  - An `AbortController` stops the loop on unmount and on a `?day=` change.
- **Acceptance:**
  - The confirm counts the days, the model-ranked ones and the pinned kept ones, and
    focus lands on Keep this plan. Escape and Keep this plan restore focus.
  - Redo keeps every row's plan on screen until its call returns.
  - Budget 4 with 5 targets: 4 calls, and the line says "Saturday waits for the queue,
    which next runs tonight at about 5:17 PM" (6:17 PM under summer time).
  - An outage at the first call gives the refused line, and every target reads "Waiting
    to be planned again".
  - A 409 at a later call stops the loop with the server's words.
  - `plan_budget` 0 makes no call and gives the budget line.
  - Plan my week appears for a day with no plan or a stale plan, fills them, and keeps
    every valid day (the request says `fill`).
  - The empty week's action is Plan my week.
- **Files:** `frontend/src/pages/AdminClosetWeek.jsx`,
  `frontend/src/pages/AdminClosetWeek.test.jsx`,
  `frontend/src/components/WeekActions.jsx` (new: the confirm and the banner),
  `frontend/src/components/WeekActions.test.jsx` (new),
  `frontend/src/components/closetClasses.js`, `frontend/src/content/adminCopy.js`.
- **Tests:** `npx vitest run src/components/WeekActions.test.jsx
  src/pages/AdminClosetWeek.test.jsx src/lib/closetWeekEdit.test.js`.

### Task 6: Tests, including the admin e2e

- **Do:**
  - In `e2e/closet-mocks.js`, make the week stateful per page. Copy the server's rules
    and lifecycle (the 2026-11-17 lesson):
    - pin and unpin, with a 409 on a worn day;
    - PUT and DELETE days, with `unpinned`;
    - feedback with `day`, then DELETE;
    - `week/plan` in its three modes, with `moved` and `queued`;
    - swap, which pins, plus `candidates?day=`;
    - `queue/run`, switched by a per-test flag between ranking and answering with the
      fixture's real outage note.

    Build the responses from `weekEditFixture.js`.
  - In `e2e/admin-closet.spec.js`, keep the week in `ROUTES` (sideways scroll, rings,
    44px and axe at four widths and both themes). Add a block "Week edits at 390px":
    - **swap:** open Wednesday, Swap the top, choose a candidate. The line says "pinned
      now", and Undo restores it.
    - **pin:** Pin Thursday, and Redo this day is disabled with its line.
    - **override:** set Wednesday to Date. The line names the changed pieces, and the
      "moved too" suffix appears on the fixture's conflicting Saturday. Back to the
      usual.
    - **an answer:** "Not this day" on a future day, then Undo.
    - **redo:** Redo the week, confirm, and see the progress and then the done line.
      With the outage flag, see the refused line and tonight's time, with the plans
      unchanged.
    - **Plan my week** on the empty-week fixture.

    Then run axe with a day open, the Swap sheet open and the confirm open, in both
    themes. Use the keyboard only for the confirm and the sheet.
  - Freeze the clock (`page.clock`) for the next-run time.
- **Acceptance:** the new tests pass locally (`npm run e2e:admin -- admin-closet.spec.js`)
  with no serious or critical axe violation, and the vitest suite is green. Read CI's
  `e2e-admin-shard (cd-1..3)` jobs that own `admin-closet`, and do not claim green from a
  local run alone.
- **Files:** `frontend/e2e/closet-mocks.js`, `frontend/e2e/admin-closet.spec.js`.
- **Tests:** `cd frontend && VITE_DAILY_SALT=local npm run build && npm run e2e:admin --
  admin-closet.spec.js`, then `npm test`, `npm run lint` and `npm run format:check`.

### Task 7: Docs and changelog

- **Do:**
  - `backend/CLAUDE.md` → Week plans:
    - `POST /week/plan`'s `mode` (`replace` default, `fill`, `redo`), `moved` and
      `queued`;
    - `follow_on` (changed days only, within the week, pins get notes, stale days left
      alone);
    - the swap route (pins; `lead.swaps`/`swapped`; queue untouched);
    - `/candidates?day=`;
    - the 14-day edit horizon;
    - `GET /week`'s `usual`, `edit_until` and `plan_budget`.

    → Planning queue: the `redo` re-queue (`failed` → `waiting` by an explicit redo
    only), and Try now's `moved`.
  - `frontend/CLAUDE.md` → Closet Week: `lib/closetWeekEdit.js`, `WeekDayControls`,
    `WeekActions`, `OutfitRows canLock`, `SwapSheet day`, the one-write-at-a-time rule,
    the Try now loop and its stops, and the Undo table in short.
  - `docs/design-system.md` → An instantly saved change: the Week page's variant. Undo
    restores the acted-on day, and days moved by the follow-on check stay moved and say
    so.
  - `docs/learnings.md`: one decision entry, "A redo keeps the plan on screen: the row is
    re-queued in place, not replaced by rule picks", with the cost (a model body that is
    waiting, and the writer table).
  - `frontend/changelog.md`: one bullet under the ship day, for example "Closet: the
    Week page can change a day's occasion, pin it, swap a piece or turn one down, and
    redo a day or the whole week. Other days move only when they would repeat." No link
    (admin pages are not linked).
  - This doc: set it to `done` and add an Outcome section.
- **Acceptance:** the docs match the code, and the changelog parses (`npm run build`). If
  the ship day opens a new `## YYYY-MM-DD`, run `update-visual-baselines.yml` on the
  branch and push an empty commit (the 2026-11-24 lesson).
- **Files:** the five docs above, plus this design doc.
- **Tests:** `VITE_DAILY_SALT=local npm run build`, and `npx vitest run
  src/designConsistency.test.js`.

## Ship notes

- **Migration:** none. The new fields are request and response fields, plus the
  `lead.swaps`/`lead.swapped` keys inside the existing JSONB `body`. `redo` writes the
  existing queue columns. `neon-rehearsal` does not run.
- **Data:** no stored row is rewritten by the deploy. Rows change only when the owner
  acts on them.
- **Checks:**
  - `backend`, `frontend`, `e2e`;
  - `e2e-admin`: open the `cd-1..3` shards that own `admin-closet.spec.js`;
  - `test_closet_response_models.py`'s count, now 41.
- **Smoke:** one new check (`POST /api/closet/plans/2026-01-01/swap` → 401). It runs on
  the deploy after merge.
- **After deploy:**
  - On a phone, open `/admin/closet/week`. Pin and unpin a future day, change its
    occasion and Undo it. Swap a piece and Undo it. Redo one future day and check
    whether the line says redone or refused.
  - Run `./scripts/render-logs.sh 30 error`.
  - The changes are not visible to anyone but the owner (admin only).

## Controller rulings (auto, 2026-11-30)

- Accepted: `POST /week/plan` `mode` (replace default / fill / redo), the redo keeps the stored plan and queues it; future-day edits through the week engine (`GET /candidates?day=`, `POST /plans/{day}/swap`, feedback window to 14 days, `GET /week` gains `usual`, `edit_until`, `plan_budget`); one `follow_on` check returning `moved`.
- Open question 1 (a quota spent earlier still spent at tonight's run): the copy stays "It tries again tonight"; it does not promise an answer. No change.
- Open question 2 (queue job spending calls on rows an override left behind): file a follow-up story under #539; out of scope here.
- Open question 3 (the client model loop holding the page): ask the model for at most **2** days per press (not the full `plan_budget`), with a visible "Asking the model…" line and the page usable meanwhile; the rest waits for tonight. Cost if wrong: a press ranks fewer days.
- Open question 4 (does a swap pin the day): **yes** — a hand-picked piece is a choice the planner must not overwrite; the status line says "Swapped and pinned". Cost if wrong: an unpin tap.

## Outcome

Shipped as one PR (#563): backend `mode`, `follow_on`, swap, `GET /candidates?day=` and the 14-day horizon; frontend `WeekDayControls`, `WeekActions`, `lib/closetWeekEdit.js`, the Try now loop and Undo. No migration.

Deviations from the plan, all by ruling or review:

- **Two model days a press**, not the full `plan_budget` (open question 3).
- **`GET /week` also answers `queue_attempts` per day and `queue_strikes`** so the struck line can say "(1 of 3 tries)". The plan named only `usual`, `edit_until` and `plan_budget`.
- **Redo the week sends one `redo` call per run of consecutive target days**, not one call for the whole span: the server plans an empty day in `redo` mode too, and the confirm counted none.
- **Another 4xx from Try now stops the loop as `refused`**, with the server's words, not as an outage.
- **Writes carry the page's abort signal.** Leaving the page or changing `?day=` stops a write chain, and Tomorrow and Back to this week are off while a write runs.
- **Undo says when a pin could not be set back**, instead of swallowing it.
- **The Week chips' scroller pads and cancels with a negative margin** so a focus ring is whole.
- **The changelog line went under 2026-11-29**, an existing heading, so no new visual baseline run is needed.
