---
type: design
status: done
kind: UI / UX + feature
mode: auto
---

# Closet Today: per-piece feedback and the funnel per slot (#552, #553)

Stories S8 and S9 of epic #539, shipped as one PR. Parent plan:
`2026-11-20-closet-picker-week-design.md`. The feedback API is #551
(`2026-11-24-closet-piece-feedback-design.md`). The picker rules are #545 to #547
(`2026-11-24-closet-picker-pool-design.md`). This builds on the plan queue (#558,
PR #677), which touches the same files. Line numbers below are from
`origin/558-closet-plan-queue` at `77ddc501`. The repo is public, so no garment names
appear in this doc, the tests or the fixtures.

## Problem

- **#552.** The API can already turn a piece down (`POST /api/closet/feedback`, #551),
  but Today has no control for it. The only way to refuse a single shirt is to
  refuse the whole outfit (Not this) or to swap it for today only.
- **#553.** When a slot is starved, nothing shows which rule emptied it. The plan body
  records only `relaxed` (the steps that were lifted) and `short` (a pool still under
  three). Today's footnote "N fit today" is counted before the minimum-pool step
  (`closet.py:480-494`). Since #546 it includes out-of-season pieces and the untagged
  pieces the pool left out, and it leaves out pieces that a relaxation step added
  (#553 comment). So it no longer describes the rules or the pool.

## Scope

In:
- **#552.** Each piece on Today offers four answers: Not today, Never for
  {occasion}, Too cold and Too warm. Each is one tap and one key press. An answer
  saves the feedback, re-plans, and says in the piece's row what changed, with Undo.
  The tile board becomes rows (mockup A).
- **#552.** A Never rules panel under the outfit lists every `never_for_occasion`
  rule, with the chip's occasion first. Each rule has a Remove button that asks
  inline first.
- **#553.** `make_plan` stores per slot: the pieces in the closet, the count left
  after each rule in order, each relaxed step with its count, the final pool and
  whether the slot is short (`body["funnel"]`). It comes from one pure function in
  `closet.py` that What-if (S20) can call without storing a plan.
- **#553.** Today shows the funnel as one table, rules down and slots across
  (mockup B's table), collapsed by default.
- **#553.** The footnote's `fit` is redefined as the sum of the day's final pools
  (see Decisions).
- `GET /api/closet/feedback` adds each row's piece name, slot and colour, so the
  rules panel can name a piece that is not in today's outfit.

Out:
- Feedback on the Week page (S19), and What-if itself (S20).
- A list of today's earlier answers with Put back (Undo covers the latest answer; see
  Open questions).
- Any tag edit from Too cold or Too warm. Feedback never edits a tag (#551). The
  Closet page's Check warmth filter already counts these flags.
- A faster rule-pick-first re-plan (the brief's "Tweak" speed, which waits for the
  week call).
- Never rules on Profile (direction B's placement).

## Solution

### The funnel (backend)

`closet.funnel(pieces, request, read, held=frozenset())` returns
`dict[slot, SlotFunnel]` for the day's slots (`Candidates.slots`). It is pure: no
database and no FastAPI. `make_plan` calls it beside `candidates` with the same
`pieces`, `request` and `read`, and stores `funnel_out(...)` as `body["funnel"]`.

So that the counts cannot drift from `eligible`, the rules become one ordered table
in `closet.py`, and `eligible` and `funnel` both read it:

| Stage key | Applies when | The rule | Relaxed by |
|---|---|---|---|
| (total) | always | `category == slot`, not transient | n/a |
| `turned_down` | always | `id not in request.excluded - held` | never |
| `held` | `held` holds a piece of this slot (tops, from the week's pinned days) | `id not in held` | never |
| `season` | `read.low < LINEN_MIN_LOW_F` | `not clearly_out_of_season` | `season` |
| `formality` | always | `fits_occasion(widen=0)` | `formality` (widen 1) |
| `tagged` | always | `is_tagged` | `untagged` |
| `bike` | `request.bike` | `bike_ok` | never |
| `repeat` | slot is `top` | `not worn_recently` | never |

The order is the mockup's order: the rules that are never relaxed come first, then
the relaxable cuts, then bike and repeat. Each stage's count is the number left after
that stage and every stage before it, with nothing lifted. The last stage's count is
the strict pool. Each relaxed step is then counted like `slot_pool`: `RELAX_STEPS` in
order, lifted cumulatively, stopping once the pool reaches `MIN_POOL`, and recorded
only when it added a piece. That gives the same steps as `Candidates.relaxed`.

The stored shape is JSON-safe. Lists are used wherever order matters, because JSONB
does not keep object key order:

```json
"funnel": {
  "top": {
    "total": 19,
    "stages": [
      {"rule": "turned_down", "count": 18},
      {"rule": "season", "count": 16, "low": 34, "below": 50},
      {"rule": "formality", "count": 9, "low": 2, "high": 4},
      {"rule": "tagged", "count": 8},
      {"rule": "repeat", "count": 2, "days": 5}
    ],
    "relaxed": [{"step": "formality", "count": 4, "low": 1, "high": 5}],
    "pool": 4,
    "short": false,
    "fixed": null
  }
}
```

`fixed` is `"lock"` (Build around) or `"photo"` (Match this) for the slot the owner's
piece fills. That slot has `stages: []`, `relaxed: []` and `pool: 0`, because
`candidates` relaxes nothing for it and never lists it as short. `pool` is
`len(slot_pool(...)[0])`, the pool before the `CANDIDATES_PER_SLOT` cap. The
numbers in each stage (`low`, `high`, `below`, `days`) let the frontend write the
table's notes without restating backend constants.

```mermaid
flowchart LR
  subgraph closet.py [closet.py, pure]
    R[RULES table] --> E[eligible]
    R --> FN[funnel]
    E --> SP[slot_pool] --> C[candidates]
  end
  MP[make_plan] --> C
  MP --> FN
  C --> B[(body: lead, alternatives, relaxed, short, footnote.fit)]
  FN --> B2[(body.funnel)]
  B --> S[store: GET /today, POST /plan, nightly, drain, week]
  B2 --> S
  FN -. S20 What-if, no store .-> W[What-if view]
```

**Every writer of `outfit_plans.body`** (learnings, 2026-11-29: list every writer
when a stored body gains fields):

| Writer | Line | Gets `funnel`? |
|---|---|---|
| `make_plan`, the only builder | `closet_today_routes.py:785-918` | yes, new |
| `store()` upsert from `GET /today`, `POST /plan`, the nightly job, the queue drain, `make_week` | `:921-993`, `:1142`, `:1230`, `:1427`, `:1627`, `:2171` | yes, because the body comes from `make_plan` |
| `POST /match` (`plan["match"] = ...`, not stored) | `:1997-2001` | yes, from `make_plan` |
| `make_week` kept row: `notes` set or popped on `dict(row.body)` | `:1389-1407` | keeps whatever the row had. An old row stays without one |
| `POST /wore`: `{**row.body, "worn_garments": ...}` | `:2103` | keeps whatever the row had |
| `store()` merge of `worn_garments` into a new body | `:951-953` | yes, from the new body |

No writer drops unknown keys, and `TodayOut.plan` is an open `dict`
(`closet_schemas.py:269-272`), so `funnel` reaches the client with no schema change.
Bodies stored before this PR have no `funnel`. Today hides the funnel panel for them
(see Decisions), and the nightly run writes new ones the next morning.

### The four answers (frontend)

```mermaid
sequenceDiagram
  participant O as Owner
  participant T as Today
  participant API as /api/closet
  O->>T: Not today on the top
  T->>API: POST /feedback {garment_id, kind}
  API-->>T: 201 {id} (or 200: already in force)
  T->>API: POST /plan {occasion, bike, lock?}
  API-->>T: TodayOut (new lead and funnel)
  T->>T: diff old and new lead by slot, write the row's status line, Undo when 201
  O->>T: Undo
  T->>API: DELETE /feedback/{id}
  T->>API: POST /plan {occasion, bike, lock?}
  API-->>T: TodayOut
  T->>T: "Undone. The top can be picked again." (+ "The {name} is back." if it is)
```

- `never_for_occasion` sends `occasion: choice.occasion`. The other three kinds send
  no occasion and no day: the server uses the owner's today.
- The re-plan keeps a Build around lock, unless the answer was on the locked piece.
  A lock beats feedback (#551), so an answer on the locked piece re-plans without
  the lock. Otherwise the answer would change nothing.
- "What changed" compares the lead before and after, slot by slot. The answered
  slot gets "Swapped the {slot}: you said {kind}." or "No other {slot} fits today:
  you said {kind}." A newly relaxed step adds the existing relaxed sentence. Too cold
  or Too warm adds "The Closet page now lists it under Check warmth." Any other slot
  the re-plan changed gets "Also new: {slots}." The new piece's row says "in for the
  {old name}".

### The rules panel and the funnel table (frontend)

- **Never rules** sits under the outfit card (mockup A). It is a disclosure button
  (`aria-expanded`) whose summary reads "{n} for {Occasion} · {m} in all" and whose
  body holds the rules. Rules are grouped by occasion, the chip's occasion first.
  Each rule shows the piece's swatch, name, slot and the day it was added, and a
  Remove button built on `ConfirmDelete` (label "Remove", confirm "Remove the rule",
  keep "Keep it", detail "The {name} can be picked for {Occasion} again."). It reads
  `GET /feedback` when it first opens and again after every answer.
- **How the pieces were picked** is a collapsed disclosure after the alternatives and
  above the footnote. Its summary reads "{n} slots · {slots} relaxed" or "nothing
  relaxed". It holds B's table: a row for "in the closet", one per stage, one per
  relaxed step any slot used (with a `relaxed` badge), then "in the pool". A cell
  where a rule does not apply shows "–" with "does not apply" hidden for screen
  readers. A cut cell is bold. A short pool is marked in text ("under the minimum"),
  not only by an underline. A fixed slot's column shows "–" down to the pool cell,
  which says "built around" or "from the photo". Under the table, one line: "A slot
  with fewer than 3 relaxes formality, then shorts and linen, then missing details.
  Turned-down pieces, the bike rule and the repeat rule are never relaxed."

## Decisions and tradeoffs

1. **Funnel counts are computed at plan time and stored in the body, by a pure
   function that shares one rules table with `eligible`.** (my call, the
   architecture decision.) The alternatives:
   - *A `GET /funnel` endpoint that computes on read.* It is always current, but it
     describes today's closet rather than the plan in view. After an answer, a wear
     or an edit, it would explain a different plan from the one on screen. It also
     costs a pieces, wears and feedback load on every open, and it does not meet the
     AC that "the plan body records" the counts.
   - *Instrument `slot_pool` to return counts.* That matches by construction, but it
     puts per-rule bookkeeping on the hot path that `candidates`, `slot_fallback`
     and Swap all share, and `eligible` is one conjunction there.
   - *Chosen.* The body explains its own plan, and pinned and worn rows keep the
     funnel they were planned with. What-if (S20) calls `closet.funnel` with a
     hypothetical `Request` and `WeatherRead` and stores nothing. A single `RULES`
     table read by both `eligible` and `funnel` is what keeps them from drifting.
     The test checks against `candidates` and `slot_pool`, and adds literal counts,
     so a silent reorder fails. The cost is a few hundred bytes per stored body and
     one more pass over about 40 pieces per plan, which is negligible beside the
     model call.
2. **`held` (a later pinned day's tops, #557) is its own stage.** (my call.)
   `make_plan` folds `reserved` into `request.excluded`, and the drain passes it for
   Today too (`:1589`). Counting it as "turned down" would tell the owner he refused
   pieces he never refused. `funnel` takes `held` and splits it out. The stage
   appears only when a slot loses a piece to it.
3. **`footnote.fit` is redefined as the sum of the day's final pool sizes (fixed
   slots left out).** (my call. The #553 comment asks to "replace or redefine".)
   Then "N fit today" means the pieces the plan really chose from, and it equals the
   funnel's pool row. `counted` and its loop keep only `skipped_recent`. Old bodies
   keep the old number until they are planned again, which happens the next
   morning. The footnote's copy is unchanged.
4. **An answer re-plans through `POST /plan`, not by swapping one tile in the
   browser.** (my call.) A full re-plan stores the plan, so the nightly job and the
   next `GET /today` agree with the screen, and it refreshes the funnel. A
   client-side swap from `GET /candidates` would be faster, but the stored plan would
   still name the refused piece (stale until the next read) and the funnel would be
   wrong. The cost is that the re-plan can change other slots (the model re-ranks),
   so "what changed" names them. On a pinned row, `store()` turns pinned into
   projected, as Not this already does today.
5. **Undo deletes the feedback row and re-plans. It does not put the old outfit
   back.** (my call.) No route stores a given body, and adding one ("store this
   body") is a write path for a client-built plan. Undo says honestly what it did:
   "Undone. The {slot} can be picked again." It adds "The {name} is back." only when
   the re-plan chose it. A `200` from POST (the row was already in force) gets no
   Undo, so Undo never deletes a rule the owner made earlier.
6. **Never-rule removal asks inline (`ConfirmDelete`). It does not save at once with
   Undo.** (my call. This answers #552's open question.) The rule was a deliberate
   choice that lasts until removed, and removing it changes nothing on screen, so an
   Undo would have nothing visible to undo. The design system's "Destructive confirm"
   row covers it (`docs/design-system.md:88`). Removal does not re-plan. The status
   says the piece "can be picked for {Occasion} again" from the next plan.
7. **All rules live in one panel, with the chip's occasion first. There is no
   per-chip list.** (my call. This answers #552's open question.) A rule for Weekend
   matters while Office is in view when the owner is tidying. Grouping by occasion
   keeps the chip's rules on top.
8. **No list of today's answers with Put back.** (my call. This answers #552's open
   question.) Undo covers the latest answer, and day-scoped answers expire on their
   own. A "Turned down today" list in the same panel is a cheap follow-up, because
   `GET /feedback` already returns those rows.
9. **Answers are hidden while the outfit is worn, and on a transient (photo)
   piece.** (my call.) A worn row is the record, and Today already hides the card's
   actions then (`AdminClosetToday.jsx:294-345`). A transient piece has no garment
   to turn down.
10. **The rows are a new `OutfitRows` component. `OutfitBoard` keeps only its `small`
    form for the alternatives.** (my call.) Today is the only full-size user of
    `OutfitBoard`, and rows and tiles share no layout. `Picture` is exported for
    reuse.
11. **The card keeps "Swap a piece".** (my call. Mockup A dropped it.) Each row has
    its own Swap, but the card's button is the way to open the sheet on a slot that
    has no row today (a layer on a warm day). Four page tests and the e2e Swap state
    use it.
12. **The funnel panel is hidden for a body with no `funnel`.** (my call.) A
    "planned before the funnel existed" line would show for at most one day.
13. **The browser test uses the admin mock suite (`admin-closet.spec.js` with
    `closet-mocks.js`), not `e2e-admin`.** (my call.) The real-backend suite would
    have to seed garments, weather and the planner, and with no model key it plans
    from the template, so it is slow and hard to pin. The mock suite already runs
    Today through 44px, axe and focus-ring loops at four widths and both themes. The
    new rows and panels get those checks for free.

## Mockup

Chosen (auto mode; the owner can still pick another):
`docs/planning/mockups/2026-11-29-closet-today-feedback-funnel/a-rows.html` (gitignored,
local), with the funnel table from `b-board-bar.html` (`D.after`, the `.ftable`).
The never-rules panel sits under the outfit on Today, as in A.

- **A. Rows, answers always visible (chosen).** Every piece is a row with its four
  answers on show, so any piece is one tap away. A's own funnel (steps with bars,
  opened inside each row) is replaced by B's single table, which compares slots at a
  glance and takes less room.
- **B. Board and one answer bar (rejected for the answers, kept for the table).** The
  board keeps its tiles, and selecting one fills a shared bar. The selected piece
  takes one tap, but every other piece takes two (select, then answer), which misses
  "one tap on a phone". B's placement of the rules on Profile was dropped too: a
  rule is made on Today and should be undone there.
- **C. Piece sheet (rejected).** Each tile opens a sheet with the answers, Swap,
  Build around and why the piece was picked. That is always two taps, and a sheet
  for a single tap is heavy.

The current page's screenshots are in the same folder (`current/`).

## Screens and states

| State | What shows |
|---|---|
| Loading, error, no plan | Unchanged (`AdminClosetToday.jsx:704-735`, `:789-800`). |
| Lead | The card: kicker, one row per piece in board order (outer, mid, top, bottom, shoes, then accessories), reason, actions. Each row: picture, slot, name, colour when there is no photo, qualifier, Swap and Build around, the four answers, and a status line (empty). |
| Built around | The locked row's Build around reads "Built around" (`aria-pressed`). Its answers re-plan without the lock (Decision 4). |
| Photo piece | Its row has Save as owned in place of Build around and no answers. |
| Worn | Rows without answers. "Worn ✓ · Change" as today. |
| Busy (an answer or re-plan in flight) | Every answer, Swap, Build around and chip is disabled. The page status says "Planning…". |
| After an answer, 201 | The answered slot's row: "Swapped the top: you said not today." with Undo. The new piece's qualifier line adds "in for the {old}". Focus moves to Undo. |
| After an answer, 200 | "Already turned down: planned again." with no Undo. |
| Slot emptied | The row reads "No other top fits today." with its status and Undo. The funnel shows why. |
| Relaxed by the answer | The status adds "Few tops fit, so formality was widened." The footnote's relaxed lines update from the new body. |
| Feedback save failed | The page's `role="alert"` line has the server's words. Nothing changes and there is no Undo. |
| Saved, re-plan failed | The status reads "Saved: you said not today. Planning again failed." with Undo (it deletes the row). The alert line has the error. The plan on screen is the old one. |
| Undo | "Undone. The top can be picked again." plus "The {name} is back." when it is. Focus moves to that slot's Not today. |
| Never rules, collapsed (default) | "Never rules · 1 for Office · 3 in all". |
| Never rules, open | Groups by occasion, the chip's first. Empty: "No never rules. Never for an occasion on a piece adds one." Load failed: an inline error with Retry. |
| A rule armed | The detail line, "Remove the rule" (danger) and "Keep it". Focus moves to Keep it. |
| A rule removed | A status line at the top of the panel: "Removed. The {name} can be picked for {Occasion} again." |
| Funnel, collapsed (default) | "How the pieces were picked · 5 slots · Top relaxed". |
| Funnel, open | The table, then the one-line rule note. |
| Old body | No funnel panel. The footnote shows the old `fit`. |

### Interactions

- An answer is a single press, with no confirm. Undo is the safety (design system,
  "An instantly saved change", `docs/design-system.md:258-264`). The status line sits
  in the answered row, under the thing that changed.
- Only one status line is filled at a time: the latest answer. Changing a chip clears
  it, as in the mockup.
- Keyboard: Tab goes row by row through Swap, Build around, then the four answers.
  Enter and Space press. There are no roving tab stops, because each answer is a real
  button and "one key press" is Enter on a focused button.
- `busyRef` already serialises calls. The answer flow (POST feedback, then POST plan)
  runs as one guarded sequence, so a second press cannot interleave.

### Phone and desktop

- **Phone (up to 700px):** the row is a grid of picture (3.5rem) and text, with the
  answers below spanning the row in four equal columns. Each answer is
  `max-[700px]:min-h-11` (44px). A two-line label wraps inside its button. Below
  360px the answers go two by two. Swap and Build around sit under the qualifier.
  The funnel table sits in `TABLE_WRAP` (it scrolls sideways inside itself, never the
  page), its cell padding narrows, and the rule notes (`small`) are hidden.
- **Desktop:** the row is picture (4.5rem), text, and answers in a 2×2 grid on the
  right. The table fits the card at 1280px.
- There is no sideways page scroll at 320, 390, 1280 or 1440 (the existing
  `admin-closet.spec.js` loop).

### Light and dark

Tokens only: `--surface` and `--line-card` for the rows and table rules,
`--text`/`--text-2` for words, `--warn-text` for the relaxed badge and relaxed row
text, `--accent` for focus rings and fills only. No text uses `opacity` (a disabled
control uses `CALM`'s dashed outline). Piece grounds are `primary_hex` or `--gc-*`,
the same in both themes, as in `OutfitBoard`.

### Accessibility

- Each row's answers are `role="group"` with `aria-label="Turn down the {name}"`.
  Each button is named "{label}, {name}" (for example "Not today, {name}"), so a
  list of buttons read on its own is unambiguous.
- Each row's status `<p role="status">` is always in the DOM (empty when idle), so a
  new line is announced. Live regions that mount already filled are often missed.
- Both disclosures are `button` elements with `aria-expanded` and `aria-controls`,
  44px on a phone, and an `h2` inside the button as in the mockup.
- Table: a visually hidden `caption` ("Pieces left in each slot after each rule"),
  `th scope="col"` for slots and `th scope="row"` for rules. "–" has hidden text
  ("does not apply"). Short and relaxed cells carry hidden text ("under the
  minimum", "{n} added"). Bars are left out: the numbers carry the value.
- Focus moves: answer to Undo. Undo to the slot's Not today. Remove to Keep it.
  Keep it back to Remove. A confirmed remove goes to the panel's status line
  (`tabIndex={-1}`).

## Sources

- `backend/closet.py:93-96` (`LINEN_MIN_LOW_F`, `MIN_POOL`, `RELAX_STEPS`),
  `:270-283` (`Request.excluded` at `:282`), `:292-307` (`Candidates.relaxed`, `short`),
  `:336-358` (`fits_occasion`, `is_tagged`, `clearly_out_of_season`), `:361-378`
  (`eligible`), `:381-417` (`slot_pool`), `:424-436` (`bike_ok`, `worn_recently`),
  `:465-538` (`candidates`, `counted` at `:480-494`).
- `backend/closet_today_routes.py:483-512` (`feedback_in_force`), `:785-918`
  (`make_plan`, body at `:897-918`), `:921-993` (`store`), `:1091-1164` (`GET /today`),
  `:1166-1231` (`POST /plan`), `:1298-1320` (`plan_reserved`), `:1385-1430`
  (`make_week`), `:1594-1630` (drain), `:1709-1747` (`GET /candidates`), `:1759-1817`
  (`add_feedback`), `:1819-1829` (`remove_feedback`), `:1831-1839` (`list_feedback`),
  `:1997-2001` (match), `:2103` (wore), `:2166-2171` (nightly).
- `backend/closet_schemas.py:94-109` (`FeedbackOut`, `FeedbackListOut`), `:266-279`
  (`TodayOut`).
- `backend/CLAUDE.md:103-119` (Closet, Piece feedback).
- `docs/planning/2026-11-24-closet-picker-pool-design.md` (Solution, the relaxation
  record). `docs/planning/2026-11-20-closet-picker-week-brief.md:162-163`, `:211-212`
  (funnel, What-if).
- `frontend/src/pages/AdminClosetToday.jsx:252-366` (`OutfitCard`), `:561-569`
  (`replan`), `:672-678` (`notThis`), `:817-841` (footnote).
- `frontend/src/components/OutfitBoard.jsx:66-89` (`Picture`), `:111-170`,
  `:173-232` (`Piece`).
- `frontend/src/lib/closet.js:415-434` (`relaxedLines`), `:472-484` (`shortLines`),
  `:487-496` (`footnoteLine`). `frontend/src/content/adminCopy.js:278-345`
  (`closetToday`).
- `frontend/src/components/ConfirmDelete.jsx:1-45`.
- `frontend/CLAUDE.md:125-132` (closet classes, 44px), `:370-383` (Closet admin, copy
  in `content/`, fixtures from the backend's shape).
- `docs/design-system.md:88` (Destructive confirm), `:258-264` (An instantly saved
  change), `:297-301` (narrow table header).
- `docs/learnings.md:3-13` (2026-11-29: list every writer; build fixtures from what
  the backend really writes), `:19-21` (a new changelog day reddens Home's
  baselines).
- `frontend/e2e/admin-closet.spec.js:8-29`, `:108-160` (STATES),
  `frontend/e2e/closet-mocks.js:91-137`, `:194-217`.
- `scripts/smoke.sh:653-683`.
- Mockups: `docs/planning/mockups/2026-11-29-closet-today-feedback-funnel/index.html`,
  `a-rows.html` (`D.card`, `rulesList`), `b-board-bar.html` (`D.after`, `.ftable`
  CSS at `:177-198`).
- Issues #552 and #553 with their comments.

## Open questions

All of the issues' questions are answered above as my calls (Decisions 3 and 6 to 8,
and the stage names). These are left for the owner:

1. **Re-plan speed.** An answer re-plans through the model when it is available
   (seconds, sometimes longer). Is that acceptable for now, or should feedback
   re-plan from the rule pick only (`use_model=False`, instant, queued for the
   model)? The brief's "Tweak" speed is the long-term answer. My default: the model,
   as today's Not this does.
2. **"Also new" when the model reshuffles.** If an answer on the top also changes the
   shoes, is naming them enough, or should the re-plan lock the untouched slots? No
   API locks more than one piece today.
3. **A "Turned down today" list with Put back** in the rules panel: a follow-up
   issue, or not wanted?

## Smoke check

`scripts/smoke.sh:660-683` pins only that `GET /api/closet/today` without a session
returns 401, that `/admin/closet/today` deep-links with 200, and that the page is
`noindex`. Nothing pins Today's content, titles or the plan body, so this PR changes
no smoke check and needs no new one. `GET /api/closet/feedback` is behind the same
admin router as the pinned `today` route.

## Plan

Each task is a separate commit with tests green. Model: Sonnet unless noted. Task 1
and Task 2 touch no files in common and can run in parallel. Tasks 3 to 5 all edit
`AdminClosetToday.jsx` and `adminCopy.js`, so they run one after another. Task 4's
backend part waits for Task 1, because both touch `closet_today_routes.py`.

### Task 1: Backend: the per-slot funnel in the plan body

- **Do:** In `closet.py`, add an ordered `RULES` table of `(key, applies, passes)`
  and rewrite `eligible` as its conjunction (same signature, same result). Add frozen
  dataclasses `Stage`, `RelaxedStep` and `SlotFunnel`. Add
  `funnel(pieces, request, read, held=frozenset()) -> dict[str, SlotFunnel]` for the
  day's slots (the same slot list and fixed piece as `candidates`; factor out a
  `day_slots(request, read, pieces)` helper that both call). Add
  `funnel_out(funnel) -> dict` (lists for ordered parts). In `candidates`, set
  `fit` to the sum of the final pool sizes of the non-fixed slots, and keep
  `skipped_recent`. In `make_plan`, pass `held=reserved` and store
  `body["funnel"] = closet.funnel_out(...)`. Update the module docstring (the funnel
  and the redefined footnote).
- **Acceptance:**
  - For a fixed fixture (about 30 synthetic pieces across five slots, with no real
    names), across office and weekend, bike on and off, low 34 and low 60, an
    excluded top, a held top, a top worn 2 days ago and an untagged piece, every
    non-fixed slot satisfies `pool == len(slot_pool(...)[0])`,
    `[r.step for r in relaxed] == list(found.relaxed.get(slot, ()))` and
    `short == (slot in found.short)`. The last stage's count equals the strict pool
    (`slot_pool` with `MIN_POOL` set to 0, or a direct count).
  - One scenario asserts literal counts for every stage of every slot, so a reorder
    of `RULES` fails.
  - `season` appears only when `low < 50`, `bike` only when bike is on, `repeat`
    only for tops, `held` only when a held piece is in the slot.
  - Locked and photo slots: `fixed` is set, stages are empty, and the slot is not
    short.
  - `found.fit == sum(f.pool for f in funnel.values() if not f.fixed)`.
  - `eligible` behaves exactly as before: the existing `test_closet.py` cases pass
    unchanged.
  - `make_plan`'s body has `funnel` with a slot for each of `Candidates.slots`.
    `GET /today` serves a stored body without `funnel` unchanged (no re-plan, no
    error).
  - `closet.py` stays free of FastAPI and database imports
    (`tests/test_physical_imports.py`).
- **Files:** `backend/closet.py`, `backend/closet_today_routes.py` (`make_plan`
  only), `backend/tests/test_closet_funnel.py` (new),
  `backend/tests/test_closet.py` (the `fit` expectations),
  `backend/tests/test_closet_today.py` (the body has `funnel`; an old body is
  served).
- **Tests:** `pytest backend/tests/test_closet_funnel.py backend/tests/test_closet.py
  backend/tests/test_closet_today.py`. Save the serialised `funnel` of the literal
  scenario as the frontend fixture source (`backend/tests/fixtures/` or inline in
  the test, so Task 6 can copy it).

### Task 2: Frontend: rows in place of the tile board on Today

- **Do:** Add `components/OutfitRows.jsx`, one `li` per piece in board order, with
  picture, slot, name, colour, qualifier, Swap and Build around (or Save as owned),
  and an empty answers slot and status slot for Task 3. Export `Picture` from
  `OutfitBoard.jsx` and reduce `OutfitBoard` to its `small` form. In `OutfitCard`,
  render `OutfitRows` in place of `OutfitBoard`, and keep the card actions, Swap a
  piece included. Add the row classes to `closetClasses.js` (`ROWS`, `ROW`,
  `ROW_PIC`, `ROW_TEXT`, `ROW_ACTS`, `ROW_FB`, `ROW_STATUS`), keep the hooks
  `outfit-row*`, and put the 44px phone targets on Swap and Build around.
- **Acceptance:** Every behaviour the board had still works: Swap opens the sheet on
  the row's slot, Build around toggles with `aria-pressed`, Save as owned works, and
  accessories come last. The alternatives still draw the small board. There is no
  sideways scroll at 320 and 390. The existing `AdminClosetToday.test.jsx` passes,
  with its queries moved from tiles to rows where they named board classes.
- **Files:** `frontend/src/components/OutfitRows.jsx` (new),
  `OutfitRows.test.jsx` (new), `OutfitBoard.jsx`, `OutfitBoard.test.jsx` (full-size
  cases move to `OutfitRows.test.jsx`), `closetClasses.js`,
  `frontend/src/pages/AdminClosetToday.jsx`, `AdminClosetToday.test.jsx`.
- **Tests:** `npx vitest run src/components/OutfitRows.test.jsx
  src/components/OutfitBoard.test.jsx src/pages/AdminClosetToday.test.jsx`.

### Task 3: Frontend: the four answers, the re-plan, what changed with Undo

- **Do:** Add a pure `lib/closetFeedback.js` with `answerKinds(occasion)` (labels
  from copy), `describeChange(before, after, {kind, slot, oldName, relaxedBefore})`
  that returns the status text and the slots changed, and `undoText(before, after,
  slot, oldName)`. In `AdminClosetToday.jsx`, add `answer(tile, kind)`: guarded by
  `busyRef`, it posts the feedback, then calls `replan` (keeping the lock unless the
  answer is on the locked piece), then sets `last = {slot, text, feedbackId|null,
  oldName}` and focuses Undo. Add `undo()`: delete the row, re-plan, write the undo
  text, and focus the slot's Not today. Render the answers as a `role="group"` in each
  row except on transient pieces and while worn. All words go in
  `adminCopy.closetToday.answers` (`notToday`, `neverFor`, `tooCold`, `tooWarm`,
  `swappedLine`, `noOtherLine`, `alsoNew`, `checkWarmth`, `already`, `replanFailed`,
  `undone`, `isBack`, `inFor`, `undo`, `groupLabel`).
- **Acceptance:** Each answer is one press. It sends the right body (an occasion only
  for never, no day). The re-plan comes after a 201 or 200. The row says what
  changed and names any other changed slots. Undo appears only after a 201, and
  deletes and re-plans. The focus moves hold. A failed save changes nothing. A failed
  re-plan keeps Undo. An answer on the locked piece re-plans without the lock. A
  changed chip clears the status. No `window.confirm`, and no copy inline
  (`adminCopyScan.test.js`).
- **Files:** `frontend/src/lib/closetFeedback.js` (new), `closetFeedback.test.js`
  (new), `frontend/src/pages/AdminClosetToday.jsx`, `OutfitRows.jsx`,
  `frontend/src/content/adminCopy.js`, `AdminClosetToday.test.jsx`.
- **Tests:** unit tests for `describeChange` (swapped, emptied, relaxed added, too
  cold, also new, 200), and page tests with `apiFetch` mocked for each state in the
  table above.

### Task 4: The never-rules panel: list and remove, with an inline confirm

- **Do (backend):** `GET /feedback` adds `name`, `slot` (category), `primary_color`
  and `primary_hex` per row, in a `FeedbackRowOut(FeedbackOut)` used only by
  `FeedbackListOut`. `feedback_in_force` already reads the name. Extend its select
  with the category and hex. POST keeps `FeedbackOut`.
- **Do (frontend):** Add `components/NeverRules.jsx`, a disclosure that loads
  `GET /feedback` on first open and reloads after each answer and each remove. It
  groups `never_for_occasion` rows by occasion, the chip's first, and gives each
  rule a `ConfirmDelete` (`label` "Remove", `confirmLabel` "Remove the rule", the
  detail line, `armedClassName` with the closet `btn('danger')` and `btn('ghost')`).
  On confirm it sends `DELETE /feedback/{id}`, then the status line, then focus.
  Render it under the outfit card in `AdminClosetToday.jsx`. The summary counts
  come from the loaded list. Before the first load, the summary reads "Never rules"
  with no counts.
- **Acceptance:** Collapsed by default. The summary counts are right for the chip.
  The empty state shows. Arm, keep and confirm work, and the focus moves hold. A
  failed delete shows the server's words and keeps the rule. A rule on a packed
  piece is not listed (the server hides it). A never answer on a row shows up in the
  panel without a reload.
- **Files:** `backend/closet_today_routes.py` (`feedback_in_force`,
  `list_feedback`), `backend/closet_schemas.py`, `backend/tests/test_closet_feedback.py`,
  `backend/tests/test_closet_response_models.py`,
  `frontend/src/components/NeverRules.jsx` (new), `NeverRules.test.jsx` (new),
  `frontend/src/pages/AdminClosetToday.jsx`, `frontend/src/content/adminCopy.js`.
- **Tests:** `pytest backend/tests/test_closet_feedback.py
  backend/tests/test_closet_response_models.py`. `npx vitest run
  src/components/NeverRules.test.jsx src/components/ConfirmDelete.test.jsx`.

### Task 5: Frontend: the funnel table, collapsed by default

- **Do:** Add a pure `funnelTable(plan)` in `lib/closet.js` that returns `{slots,
  rows, summary}` from `plan.funnel`, or null when there is none. Rows are "in the
  closet", the union of stage keys in `RULES` order (a slot without the stage gets
  `null`, shown as "does not apply"), the union of relaxed steps in `RELAX_STEPS`
  order, then the pool. Add `components/FunnelTable.jsx`, a disclosure with the
  table in `TABLE_WRAP`, after the alternatives and above the footnote. Labels and
  notes come from `adminCopy.closetToday.funnel`, built from each stage's numbers
  ("fits Office" with the note "formality 2 to 4"; "not shorts or linen" with "low
  34° is under 50°"; "not worn in 5 days"; "not kept for a pinned day").
- **Acceptance:** Hidden when `plan.funnel` is missing. Collapsed by default, and the
  toggle's `aria-expanded` follows it. The numbers match the fixture body exactly.
  "does not apply", short and relaxed are marked in text. A fixed slot shows "built
  around" or "from the photo". The table scrolls inside its wrap at 320px, with no
  page scroll. The funnel updates after an answer (a new body).
- **Files:** `frontend/src/lib/closet.js`, `frontend/src/lib/closet.test.js`,
  `frontend/src/components/FunnelTable.jsx` (new), `FunnelTable.test.jsx` (new),
  `frontend/src/pages/AdminClosetToday.jsx`, `frontend/src/content/adminCopy.js`,
  `closetClasses.js` (`FUNNEL_*`).
- **Tests:** `funnelTable` against the Task 1 fixture (every cell), and the
  component's collapse, a11y names and fixed slot.

### Task 6: Component tests and one browser test

- **Do:** Give `AdminClosetToday.test.jsx` the full flow on one page: an answer,
  then the status, Undo, the panel showing the new rule, removing it, and the funnel
  changing between bodies. In `e2e/closet-mocks.js`, add `funnel` to `TODAY.plan`,
  copied from the Task 1 fixture (frontend/CLAUDE.md: fixtures come from the
  backend's shape), and make the mock stateful: `POST /feedback` returns a row with
  an id and remembers it, `GET /feedback` lists the remembered rows, `DELETE` drops
  one, and `POST /plan` returns a second `TODAY` whose top differs and whose funnel
  shows the turned-down count. Today's non-GET fallback (an echoed body) would break
  `take()`. In `e2e/admin-closet.spec.js`, add one test at 390×800 and 1280×800:
  press Not today on the top, see the swapped line, press Undo, see the undone
  line, open Never rules, remove a rule through Keep it and then Remove the rule,
  and open the funnel. Add `STATES` entries "Never rule armed" and "Funnel open", so
  the focus-ring and axe loops cover them. The 44px loop covers the answers.
- **Suite (my call):** the admin mock suite (`admin-closet.spec.js`, desktop project,
  viewport set per test), not `e2e-admin` (Decision 13).
- **Acceptance:** The new test passes on both widths. Axe finds no serious
  violations on Today with both panels open, in both themes. The phone tap-target
  test passes with the answers in place.
- **Files:** `frontend/src/pages/AdminClosetToday.test.jsx`,
  `frontend/e2e/closet-mocks.js`, `frontend/e2e/admin-closet.spec.js`.
- **Tests:** `npx playwright test e2e/admin-closet.spec.js` locally. The full suite is
  CI's, and nobody claims green before reading CI.

### Task 7: Docs and changelog

- **Do:**
  - `backend/CLAUDE.md`, Closet: the `funnel` body key (shape, stage order, `held`,
    `fixed`), the redefined `footnote.fit`, the plan-body writers table in short,
    and the names on `GET /feedback`.
  - `frontend/CLAUDE.md`, Closet admin: Today's lead is `OutfitRows` (answers per
    row), `OutfitBoard` is small only, and the `NeverRules` and `FunnelTable`
    panels.
  - `docs/design-system.md`, "An instantly saved change": name Today's answers as an
    instance.
  - `frontend/changelog.md`: one bullet under the ship day ("Today: turn down a
    single piece (not today, never for this occasion, too cold, too warm) and see
    why each slot has the pieces it has.").
  - `docs/learnings.md`: one entry (a decision: funnel stored per plan from a shared
    rules table).
  - This doc: set it to `done`, and tick the boxes on #552 and #553.
- **Acceptance:** The docs match the code. The changelog bullet is in the voice of
  its neighbours. If the ship day opens a new `## YYYY-MM-DD` heading, Home's visual
  baseline is refreshed (`update-visual-baselines.yml`), per the 2026-11-24
  learning.
- **Files:** the six above.
- **Tests:** none beyond CI, plus `designConsistency.test.js` and the copy scan if
  they read the docs they cover.

## Ship notes

- **Migration:** none. `outfit_plans.body` is JSONB and `funnel` is a new optional
  key. `GET /feedback` gains response fields only. Old bodies have no funnel and a
  `fit` with the old meaning until the nightly run (or any re-plan) writes them
  again. The UI handles both.
- **Smoke:** nothing in `scripts/smoke.sh` pins Today's content or the plan body
  (only the 401, the 200 deep link and `noindex`), so there is no smoke change and
  no post-deploy surprise.
- **After deploy:** open Today on a phone, answer Not today on a piece, check that
  the row says what changed and that Undo works, then open the funnel and compare
  its pool row with the footnote's "fit today" (they should match from the next
  plan). Check that the never rule shows in the panel.

## Outcome

Shipped as planned, with these deviations:

- The end-to-end test went into the admin suite (`e2e/admin-closet.spec.js`), not a spec of its own.
- The funnel fixture is one JSON file, `backend/tests/fixtures/funnel_literal.json`. The backend test loads it and pins it to the planner; `src/testing/funnelFixture.js` is a JS copy that a vitest compares with the file (the e2e mocks import the JS copy, which Node cannot do with the JSON directly).
- `footnote.fit` became the sum of the final pools, so the footnote says "in play" instead of "fit today".
- The answers are hidden on every row while the outfit holds an unsaved photographed piece, with a line saying why.
- The card has one live region for the status text; the row's line is not a live region.
- The status line's "in for the ..." moved into the row's text, under the usage line.
- No "relaxed" badge on a piece row (the funnel and footnote say it).
- Card actions stay 36px on a phone: that is older than this change.
