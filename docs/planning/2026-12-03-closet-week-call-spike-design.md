---
type: design
status: done
pr: 707
kind: spike (kept script)
mode: gated
---

# Closet picker: measure one week's ranking call (#556, S12 of #539)

## Problem

The week design (`2026-11-20-closet-picker-week-design.md`, Decisions: "One call for the
week", "Model tier", "Photos in the week call", "Quota across the speeds") rests on one
unmeasured assumption: that **one** call for seven days, on a **full Flash** model with
photos, answers inside `llm.TIMEOUT` (120 s), fits the model's output, validates day by
day, and picks better than a lite model. Today's single-day call with 10 to 16 photos
took about 25 s, and up to 40 s (`backend/scripts/README.md`, #400 probe section). S15
(#559, judgement model order) and S16 (#560, weekly baseline job) wait on the answer.

## Scope

In:
- A probe script, `backend/scripts/closet_week_call_probe.py`, documented in
  `backend/scripts/README.md`, run against a **local** copy of the closet.
- A spike-local week prompt: seven days' shortlists in one prompt, each piece's photo sent
  once for the week, per-day answers validated by the existing `closet_rank.validate`.
- Runs on a pinned full Flash model and a pinned lite model on the same week; picks side by
  side.
- A quota table: requests per model per day for the week call (redo and review) against the
  nightly jobs' Gemini calls.
- Result: report outside the repo; numbers and recommendation in a comment on #539, in
  this doc's Outcome section, and S15/S16 updated if one call for the week is overturned.
- Fixing the local copy helper (outside the repo) so a fresh copy can be taken.

Out:
- The week view, the queue, the judgement model order (S15) and the baseline job (S16).
  The week prompt here is throwaway; S16 builds the real one.
- Any production change. No migration.

## Solution

```mermaid
flowchart LR
  P[(prod Neon)] -- Joey runs copy helper, read only --> L[(local closet_probe)]
  L --> W[rule week: 7 days' shortlists]
  W --> B[week prompt: days + deduped photos]
  B --> F[pinned full Flash]
  B --> T[pinned lite]
  F & T --> V[validate per day]
  V --> R[report JSON in ~/Developer/closet-seed/]
  R --> N[numbers + recommendation: #539 comment, Outcome]
```

1. **Week.** Build the next seven days as the queue would: each day's slot shortlists
   from the same code path `make_plan` / `run_queue` use (`closet_today_routes.py`),
   against the local DB. Rule picks only; nothing calls a model to build the week.
2. **Prompt.** One prompt that lists each day (date, weather/occasion context the day
   prompt already carries) with its shortlist, numbering garments once across the week.
   Photos: the union of every day's photo picks (`closet_rank.image_picks`, 4 per slot),
   each garment's photo once, under `IMAGE_BUDGET_BYTES`. Answer schema: an array of
   seven `{date, outfits}` entries, `outfits` as `closet_rank.SCHEMA` today.
3. **Calls.** `GeminiProvider(key, model=<name>)` pins one model (no chain, no fall
   through). The script's own per-call timeout is raised to 300 s so a call past 120 s is
   measured rather than cut off; the report flags it as over `TIMEOUT`. Default models:
   `gemini-3.6-flash` (first of `VISION_ORDER`) and `gemini-3.5-flash-lite`, both
   overridable. `--repeats` (default 2) per model; a text-only run per model as a control
   (`--text-control`, default on).
4. **Measure, per call:** wall time vs 120 s and vs the chain's 150 s budget; prompt
   bytes, image count and base64 bytes; output characters and `usageMetadata` token
   counts where the response carries them, against the model's published output limit;
   days that pass `validate` out of seven, with each day's reasons for dropped picks;
   the error, if any.
5. **Side by side.** For each day, Flash's picks and lite's picks next to each other
   (garment names: that is why the report stays out of the repo).
6. **Quota table.** Computed, not called: per model per day, the week call's requests
   (one per redo, one per review, plus retries the chain would make) against the nightly
   consumers' defaults (closet tag queue, closet plan queue, comic tags, intake budget,
   Sunday Review opinions), using the 20/day per model figure in `llm.py`. Printed by the
   script from the constants, so it moves when they do.

## Decisions and tradeoffs

- **Pinned models, not the chain.** The question is "can Flash do it, and is lite worse",
  so each answer must come from a named model. Cost: a pinned 503 fails the run instead of
  falling through; the script records it and moves on.
- **Raised timeout in the probe.** Measuring against a 120 s cap would only say "over";
  the recommendation needs the real figure.
- **Spike-local prompt, not production code.** Keeps the spike from deciding S16's
  interface. The script imports the pure helpers in `closet_rank.py` and the DB helpers in
  `closet_today_routes.py`, as the #400 probe does.
- **Quality comparison is Joey's read.** The script cannot judge which week is better; it
  lays the picks side by side and Joey marks a preference per day in the summary.
- **Free-tier cost of the spike itself:** with defaults, 2 models x 2 repeats x 2 (photos,
  text) = 8 requests, at most 4 per model. Run it in the day, not near the nightly jobs.
- **Local data only.** `--database-url` / `PROBE_DATABASE_URL`, non-local host refused
  unless `--allow-remote` (as the #400 probe does). The API key comes from the main
  checkout's `backend/.env` via `main_checkout_env()`.

## Sources

- `backend/llm.py`: `TIMEOUT` :45, `THINKING_LEVELS` :68, `TEXT_ORDER` :87,
  `VISION_ORDER` :95, `MAX_TOKENS` :109 (Anthropic only, :798), `TOTAL_BUDGET_SECONDS`
  :158, quota note :182-186, `GeminiProvider` pinning :443-456.
- `backend/closet_rank.py`: `IMAGES_PER_SLOT` :42, `IMAGE_BUDGET_BYTES` :43, `SCHEMA` :55,
  `image_picks` :195, `within_budget` :211, `build_prompt` :223, `validate` :305.
- `backend/closet_today_routes.py`: `load_pieces` :484, `shortlist_images` :763,
  `rank` :834, `make_plan` :927, `make_week` :1702, `run_queue` :2269.
- Prior art: `backend/scripts/closet_rank_images_probe.py` and its README section
  (`backend/scripts/README.md`, #400 probe); its tests use fakes.
- Model output limits: to be read from Google's Gemini model docs at run time and cited in
  the Outcome (not assumed here).

## Open questions

- Is `rank.images` on in production? Not needed for the spike (the probe sends photos
  regardless), but the recommendation reads differently if it is off.
- The design doc's open question (GeminiProvider's own timeout below `llm.TIMEOUT`) is
  answered as a side effect: the report records whether any call was cut before 300 s.

## Outcome (2026-12-03)

Run against a local copy of the closet taken that evening (50 garments, 49 active, all
with a photo; 202 forecast hours) for the week 2026-12-04 to 2026-12-10. Each call sent
one week: 7 days, 34 to 35 candidates a day, **30 photos (277 KB base64) sent once**,
none trimmed by the budget. Reports stay outside the repo (garment names).

| Model, thinking | Calls | Wall time | Days passing | Notes |
|---|---|---|---|---|
| `gemini-3.6-flash`, HIGH, photos | 2 | 503 at 3.4 s; 68.6 s | 7/7 | +6.0k thinking tokens |
| `gemini-3.6-flash`, HIGH, text | 2 | 117.0 s; 84.8 s | 0/7 (date form); 7/7 | +10.9k / +7.7k thinking |
| `gemini-3.6-flash`, LOW, photos | 6 | 21.1, 13.6, 22.4, 15.1, 109.9, 90.1 s | 7/7 once the date matched | 4 of 6 wrote the date as `2026-12-04 (Friday)` |
| `gemini-3.5-flash-lite`, MINIMAL | 4 | 9.7, 9.3 (photos); 6.6, 6.7 (text) | 7/7 every call | |
| `gemini-3.5-flash-lite`, LOW, photos | 2 | 8.2, 7.5 s | 7/7 | |

- **Size:** answers were 1.1k to 1.7k output tokens (4.4k to 6.4k characters), `finishReason`
  STOP every time, against a 65,536 output limit for both models
  (https://aistudio.google.com/docs/models/gemini-3.6-flash, .../gemini-3.5-flash-lite).
  A repeat of the same prompt reused about 34k cached tokens.
- **Time:** every Flash call stayed under `TIMEOUT` (120 s); 2 of 6 at LOW and 3 of 3 at
  HIGH were over the first model's share of a chain (150 s / `SHARE_SPREAD` = 50 s).
  Lite never exceeded 10 s. The job-deadline flag is a per-call lower bound (the 270 s is
  shared by the night's calls).
- **Thinking:** both models accept minimal, low, medium and high
  (https://aistudio.google.com/docs/thinking); 3.6-flash's own default is medium, which
  `THINKING_LEVELS` pins to MINIMAL.
- **Dates:** the first prompt asked for each date "exactly as written" next to a line
  `2026-12-04 (Friday) - …`; Flash copied the weekday, lite did not. The probe now matches
  the leading ISO date and the prompt asks for YYYY-MM-DD only.
- **Quality (Joey, blind, sides shuffled per day):** Flash at LOW better on 5 days, lite
  better on 2, no ties. One week, one read: a lean, not proof.
- **Quota:** `gemini-3.6-flash` reached its 20 requests that day (the nightly run's share
  plus about 10 probe calls). From the code's defaults, with `rank.images` on, it has 11
  left after the nightly jobs and 0 if intake spends its budget there first.

### Recommendation

1. **One call for the week stays.** It fits with room to spare and per-day validation
   holds; the per-day fallback is not needed for size.
2. **The week call runs Flash at LOW thinking**, not HIGH (HIGH took 69 to 117 s and 6k
   to 11k thinking tokens for no measured gain).
3. **Its own time budget, not a slot in the 150 s chain:** a single call up to `TIMEOUT`
   with one retry, since it runs from the queue with nobody waiting. Flash's tail (90 s,
   110 s) would miss a 50 s share about a third of the time.
4. **Lite as the last resort, ahead of rule picks** (changes the design's "no fall
   through to a lite model", Joey's decision 2026-12-03): lite was valid 7/7 every call
   in under 10 s and won 2 of 7 days. Claude Haiku still does not count.
5. **Reserve the week call's requests** (1 to 3 a night on the planning night) before
   intake can spend the vision-first model, or lead the order with a full Flash model
   intake does not hit first.
6. **Pin the date format** in the week answer (a schema pattern or days by position).
7. **Photo cap stays at 4 per slot**: the week needed 30 photos, none trimmed.

Accepted spike limits: the probe rebuilds the week's shortlists without the week engine's
pinned-day look-ahead, `not_this` reasons or stored-plan seeding, and describes each piece
as of its first day; latency and size depend on shortlist and photo counts, which match.

Pending: two `gemini-3.6-flash` LOW calls with the YYYY-MM-DD prompt (quota reset
2026-12-04), to confirm 7/7 without the lenient match.

## Smoke check

None: nothing ships to production. The PR adds a script, its README section and its test.

---

# Plan

Model: Sonnet for Task 2 and 3. Tasks 1 and 4 are mine and Joey's.

### Task 1: fresh local copy (outside the repo) — me, then Joey runs it

- Update `~/Developer/closet-seed/copy-closet-to-local.sh`: build the schema with the
  main checkout's `backend/.venv` (the `closet-probe` worktree is gone), and copy every
  closet table current `main` has (list from `backend/migrations/versions/` and the models;
  the S1 to S11 tables included).
- Rehearse with `CLOSET_SOURCE_URL` set to a local DB (never production).
- **Joey runs** the production read: `! bash ~/Developer/closet-seed/copy-closet-to-local.sh`
  and pastes the 4/5 counts back.

Acceptance: rehearsal passes; Joey's run reports counts; `closet_probe` exists locally.

### Task 2: the week prompt helpers and their test

Files: `backend/scripts/closet_week_call_probe.py` (pure part), 
`backend/tests/test_closet_week_call_probe.py`.

- `week_prompt(days) -> (text, images, index_map)`: numbers garments once across the
  week, unions photo picks with each garment's photo once, applies `within_budget`.
- `week_schema()`: seven `{date, outfits}` entries over `closet_rank.SCHEMA`'s outfit item.
- `validate_week(answer, days)`: runs `closet_rank.validate` per day; one bad day does not
  discard the others; returns per-day pass/fail with reasons.
- `quota_table()`: from the `llm.py` constants and the nightly budgets' defaults.

Tests (fakes, no DB, no network): a garment shortlisted on three days is sent once; a
malformed day fails alone; a missing day counts as failed; the budget trims from the end.

### Task 3: the probe runner and README

Files: same script (runner), `backend/scripts/README.md` (new section after the #400
probe).

- CLI as the #400 probe: `--database-url`, `--allow-remote`, `--out` (default
  `~/Developer/closet-seed/week-call-report-<date>.json`), `--models`, `--repeats`,
  `--no-text-control`, `--start` (default tomorrow).
- Builds the week from the local DB, runs the calls with a 300 s per-call ceiling, writes
  the report (measures per call, side-by-side picks, quota table) and prints a summary
  **without garment names** (safe to paste into the issue).
- README: purpose, the local-only rule, what one run costs from the free quota, how to read
  the summary.

Acceptance: `./.venv/bin/pytest tests/test_closet_week_call_probe.py` green;
`--help` runs; a dry run against an empty local DB stops with a clear message.

### Task 4: run, read, record — me with Joey

- Run against `closet_probe` (in the day, away from the nightly window).
- Joey reads the side-by-side picks and marks which model's week is better per day.
- Write the Outcome section here (numbers, one call vs per-day, photo cap, model order,
  with Google's output limit cited), post the same on #539, and update #559/#560 if the
  result overturns one call for the week.
- Changelog: none (no shipped feature; a probe script is not a public change).

### Ship notes

No migration. No production change. Docs-only + script PR; CI runs `backend` (the new
test). Merge closes #556.
