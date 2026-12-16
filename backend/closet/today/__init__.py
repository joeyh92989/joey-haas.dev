"""Today: the day's outfit plan, its re-plans, Wore this and the nightly plan.

The package (#1113): `routes.py` composes the route modules (`today`, `plans`,
`feedback`, `overrides`, `match`, `wore`, `jobs`) in the original registration
order and owns `install(app, deps)`; the helper layers are `base`, `schemas`,
`deps`, `reading`, `plan`, `facts`, `week` and `queue`. Each module opens with what
it owns. What follows is the whole feature, unchanged by the split.


- **A plan is one row per day x occasion x bike** (`outfit_plans`), its
  `body` the whole answer the page renders: the weather read, the lead and
  two alternatives, `ranked_by`, `model_note` and the footnote. GET
  `/today` answers the stored plan, or plans on open and stores it; POST
  `/plan` re-plans (an occasion chip, Build around, Not this) and
  overwrites it. GET re-plans a stored plan that names an inactive garment
  (keeping a still-active Build-around lock); `stored_only` lets the Home
  card read without planning and answers no plan when the stored one is stale.
- **One model call per plan**, Discover's contract (`rank`, never raises):
  `closet/domain.py` filters and ranks, `closet/rank.py` asks the model to choose
  by indices, and any failure is the template plan with the reason in
  `model_note`. Nothing is read from the database during the call.
- **Not this** stores the turned-down lead as an `outfits` row with
  `not_this` set and no `wears`, so the reason is kept as feedback (the
  prompt reads the five most recent) without counting as worn. Every
  history read below takes `not_this IS NULL` only.
- **Match this** (`POST /match`) tags one photo in one call and plans
  around it as a transient garment: nothing is written. `POST
  /garments/from-match` (Save as owned) is the only way it persists.
- **Wore this** (`POST /wore`) writes one `outfits` row and a `wears` row
  per garment for today in Denver. A second Wore this the same day (the
  "Change" path) replaces the first, wears and all. A `day` within the last 14
  days backfills a missed day (under `job_lock`, then `follow_on`; answers
  `{worn, moved}`) and `DELETE /wore/{day}` undoes one (#833).
- **The nightly step** (`POST /jobs/plan`, a job route) plans tomorrow once
  per occasion chip in the profile's default week, with tomorrow's default
  bike, so Today paints from a stored row whichever chip is pressed; it
  then drains the plan queue (#558) on the same 270 s deadline, unless the
  night's model already failed (`queue.skipped`), and writes `plan.last_run`.
- **The weekly baseline** (#560): `POST /jobs/week` (a job route, under
  `job_lock`) acts only on the night before the profile's `plan_day`: the rule
  week (`make_week`, `fill`), then one call on the judgement order
  (`judgement_factory`, `closet/week.py`) for the days neither pinned nor worn,
  each valid day stored as a model plan (`picked_by: "full"`), the others left
  as their rule pick, `waiting`, no strike. It writes `week.last_run`.
  On every other night (#561) it follows the weather over the rest of the
  planned week: a projected day whose stored read moved past
  `closet.domain.weather_moved` is re-planned with all the others in one call (a
  failed call keeps each day's plan), and a pinned day gets a weather note
  ("12 degrees colder than when you pinned this"), never a change. The run
  counts them as `replanned` and `pinned_notes`.
  Every plan body says how it was picked: `picked_by` `rules` | `quick` |
  `full`, and model plans `answered_by`.

- **The plan queue** (#558): a plan stored without a model answer is
  `waiting`; `POST /plans/queue/run` ("Try now" on Today, not a job route)
  gives the next waiting plan one model call under `job_lock`, 409 when busy.

- **Week plans** (#557): `POST /week/plan` plans 1-7 days with the rule picks
  only (no model call), each day seeing the earlier ones as projected wears;
  pinned and worn rows are kept. It runs under `job_lock` (409 when busy) and is
  not a job route. `POST /plans/{day}/pin` pins or unpins a day (404 without a
  plan, 409 when worn). `GET /days`, `PUT` and `DELETE /days/{day}` read and
  set the per-day occasion and bike override (today..+14, NULL falls back to
  the weekly pattern; PUT replaces the whole override); `effective()` picks
  the day's row. A change of override unpins a pinned row under the old key
  (`unpinned`) and is 409 on a worn one. Wore this marks the day's plan `worn`
  and records `worn_garments`. The nightly step and GET /today never
  overwrite a pinned or worn row; an explicit re-plan unpins. `make_week`
  plans over one `ClosetSnapshot` (#982, `closet/snapshot.py`) instead of
  reading the closet per day, and commits per day: a failed run leaves earlier
  days stored, a re-run converges.
  `POST /week/plan` takes a `mode` (#563): `replace` (default), `fill` (keep
  every valid plan, model-ranked ones too) or `redo` (keep the stored plan and
  queue it again: `waiting`, strikes reset, a `failed` day included), and
  answers `moved` (later days the follow-on check planned again because they
  now repeat a changed day; `follow_on` never moves a pinned or stale day) and
  `queued` (days now waiting for the model).
  `POST /plans/{day}/swap` (#563) puts a server-built tile in the stored lead,
  records the original in `lead.swaps`, pins the day and runs `follow_on`;
  it takes `job_lock` (409 when busy), reads the row `FOR UPDATE` and is not
  a job route. `POST /plans/{day}/look` (#835) applies a saved look the same
  way (the plan row, then the look, then its garments, all locked; the lead
  becomes the look's pieces and the day is pinned). `PUT` / `DELETE /days/{day}`
  take `wore_lock(day)`, then
  `job_lock` (409 when busy), and read the old row `FOR UPDATE` (#1027).
  `GET /candidates?day=` reads that day's forecast, feedback and projection.
  `GET /week?day=` (#562) is the read: the seven stored rows of the week holding
  `day` (Sunday first), each with its queue fields, notes and a `stale` label
  (`inactive`, `laundry` or `turned_down`), plus the cached weather. It plans,
  stores and deletes nothing, takes no `job_lock` and is not a job route.
  `GET /whatif` (#564) is What-if: `make_plan(use_model=False)` for a day, an
  occasion, a bike and optionally typed `low` and `high`, answered and stored
  nowhere. No model, no `store`, no `job_lock`, not a job route.

- **The plan queue** (#558): `store()` marks a plan stored without a model
  answer (the week engine's rows, a day-plan whose model call failed or was
  skipped, `use_model=False`) `waiting` when it is for today or later and not
  worn; a model answer sets `none`. `_drain(session, budget, deadline)` gives
  each waiting row (attempts < 3, by day) one model call, once per run; an
  unusable answer or another non-transient error is a strike with a note, the
  third makes the row `failed` (the note then the cause alone). An outage
  (quota, rate limit, overload, 5xx, timeout, unreachable), no time and no
  model stop the run with no strike, the row left waiting. The nightly step
  drains from tomorrow after its plans with `plan_budget` and the same
  deadline (`plan.last_run.queue`); `POST /plans/queue/run` ("Try now" on
  Today) drains one call from today under `job_lock` (409 when busy; not a
  job route). The nightly step plans no chip over a model-ranked plan that is
  waiting again (a redo, #563): the drain asks the model for it, and a failed
  call leaves the plan on screen.

Admin only, at the router. A separate module from `closet/routes.py`, which
owns garments, the profile and tagging; this one reads those and writes
only plans, outfits, wears and day overrides (and a garment on Save as owned).
Spec and plan: docs/planning/2026-11-09-outfit-design.md (PR C, task 14).
"""
