---
type: design
status: planned
issue: 1294
epic: 1289
kind: spike, then UI / UX (one public page, static data only)
mode: gated
---

# Public closet sandbox (epic #1289, spike #1294)

A page at `/shelf/closet` where a visitor sets the morning and afternoon temperature, the occasion and
whether they are biking, and sees what the closet's real rules pick from an invented wardrobe. This doc is the
spike's findings and the spec for the stories it files.

## Problem

The closet picker is one of the larger pieces of the site and only shows behind sign-in. A public page has to
show how it decides without a real garment, an API call, a model call or admin code in its chunk.

## Scope

**In:** one public page, the invented wardrobe, a generated answers file, the check that keeps the file true,
and links to the page from the shelf tour and Projects.

**Out:** removing or locking pieces, rain, snow, wear history, saving or sharing a result, trips (#814), and
any real closet data.

## What the spike found

The spike ran `backend/closet/domain.py` as it is on `main` over 19 invented pieces.

- The filter, scoring and outfit steps need no database, clock or model: `candidates` and `template` take
  pieces, a `Request` and a `WeatherRead`.
- Temperatures 0 to 100 °F in steps of 5, afternoon never below morning: 231 pairs. Times 6 occasions, times
  bike or not: **2,772 combinations, 291 distinct answers, 74 distinct top outfits**.
- A plain dump is 411 KB raw. With pieces and rules as indexes and one grid of answer numbers it is **110 KB raw,
  9 KB gzipped**. The explanation fields in D6 will add to that. Generating takes half a second.
- No needed slot was ever empty, but some end with 2 pieces after every rule is loosened. `_relax` keeps loosening
  a short slot and records only the steps that added a piece, so the failing rule has to be read against the
  recorded steps (story 1). Every piece is in the top outfit for at least one combination, after two pieces were
  changed (a warmth 3 jacket can never win: an outer layer is only asked for when the target is 4 or 5).
- Rain changes no pick, only the sentence. Snow only helps boots. Both stay off the page.
- The stored funnel (ADR 0007) counts pieces per rule. It does not say which rule removed which piece, but
  each row of `RULES` takes one piece, so the first failing rule can be worked out.

## Decisions

| # | Decision | Who |
|---|---|---|
| D1 | The visitor changes weather, occasion and bike only | Joey |
| D2 | The page lives at `/shelf/closet`, beside `/shelf/intake` | Joey |
| D3 | Layout A (the whole wardrobe in view, every piece marked) with B's temperature steppers and large outfit | Joey |
| D4 | Drawn garments, tinted per piece; no photos and no swatch mode | Joey |
| D5 | Answers are precomputed by the Python rules and committed as JSON. No rule is written in JavaScript | My call |
| D6 | The file also carries the numbers the explanations quote: each slot's target and what it was read from, the formality range used, the first failing rule per piece | My call |
| D7 | A backend test regenerates the file and fails when it differs from the committed one | My call |
| D8 | The request's day is fixed and no invented piece has seasons, so the date never changes an answer | My call |

**Why precompute (D5).** A JavaScript copy is about 600 lines that can drift from the picker, and its only gain
is letting a visitor remove pieces, which D1 leaves out. Precomputing gives up arbitrary temperatures: the
steps are 5 degrees. If piece removal is wanted later, this decision has to be reopened.

**Why D6.** The mockups explain picks by re-typing rule numbers (the formality ranges, the 50° line for shorts
and linen, the warmth bands, the temperature each target is read from). In the real page that would be the drift D5 avoids, so the generator writes them.

**What D7 costs.** A PR that changes a closet rule must rerun the generator, or `backend` fails. The failure
message names the command.

```mermaid
flowchart LR
  W[Invented wardrobe] --> G[scripts/record_closet_sandbox.py]
  R[closet/domain.py rules] --> G
  G --> J[closet-sandbox.json, committed]
  J --> P[/shelf/closet, lazy chunk/]
  T[pytest: regenerate and compare] -. fails on a difference .- J
```

## Mockup

`docs/planning/mockups/2026-12-23-closet-sandbox/d-chosen.html` (local, out of git; also
[on a private page](https://claude.ai/artifact/XtZYonSMdbinmWRyRcgcAR)).

- **Rejected:** B alone (the rules are hidden until a tap, and showing them is the page's point); C, a guided
  story (longest page, outfit last).
- **States:** picked; passed and ranked lower; ruled out, with the rule in words; not needed today (the day asks
  for no such layer); let in because a rule was loosened. Each is a word and a border style, never colour alone.
- **Interaction:** an afternoon below the morning is not possible: moving one past the other moves both, and
  the page says so. One polite status line per change.
- **Widths:** 400 and 1280 px, light and dark. One compact row per piece on a phone.
- **New components:** garment drawings, piece card with state marks, temperature stepper, large outfit strip, and
  a controls bar that docks to the bottom edge on a phone. Reused: `PageHeader`, `Card`, buttons and chip radios.
  The admin closet components are not reused: they import admin modules.
- **Starting state:** 40° and 60°, office, no bike.

## Stories

Filed as sub-issues of #1289, in this order.

### 1. Closet sandbox: answers file from the real rules

- [ ] `backend/scripts/record_closet_sandbox.py` writes `frontend/src/content/closet-sandbox.json` from an
      invented wardrobe of 15 to 20 pieces kept in `backend/closet/sandbox.py`. No database, network or model.
- [ ] `closet/domain.py` has a pure function giving the first failing rule for each piece of a needed slot. It
      counts a rule as loosened up to the last step recorded in `Candidates.relaxed`, not every step tried.
      A test over every combination shows the pieces it clears are exactly the pieces `candidates` ranks,
      slots that end with 2 pieces included.
- [ ] `closet/domain.py` also gives the temperature each slot's target is read from, and `targets` uses it, so the
      arithmetic exists once.
- [ ] Per answer the file holds: outfits; each slot's ranked pieces with scores; the rule per removed piece; the
      loosened rules; each slot's target and source temperature; the formality range used. The weather sentence is
      stored per combination. Pieces and rules are indexes, with one grid from inputs to answer.
- [ ] A backend test regenerates the file in memory and fails on any difference, naming the command to run.
- [ ] Tests cover: every combination has a top outfit, no needed slot is empty, every piece is a top pick
      somewhere, and the file is under 200 KB raw and 20 KB gzipped.
- [ ] A test holds the file to a fixed list of allowed keys, and every invented piece to no seasons, no wear
      history, not in the laundry.
- [ ] `src/content/closet-sandbox.json` is in `frontend/.prettierignore`.
- [ ] `closet.sandbox` is covered by the purity test in `test_physical_imports.py`.
- [ ] `backend/scripts/README.md`, `backend/closet/README.md` and `backend/CLAUDE.md` say what it is and when to
      rerun it.

### 2. Closet sandbox: the page at /shelf/closet

Waits on story 1.

- [ ] Matches `d-chosen.html` at 400 and 1280 px, light and dark. The states, controls and starting state are
      described in this doc's Mockup section, for a checkout without the file.
- [ ] Every value shown comes from the file. No rule number is written in JavaScript.
- [ ] The words and route live in `content/closetSandbox.js`; only the lazy page reaches the JSON. The entry
      check fails if the JSON reaches the entry chunk, and a test fails if `SearchDialog` can reach it.
- [ ] `ClosetSandbox` is in `PUBLIC_CHUNKS`, and a source test forbids it from reaching `lib/api.js`,
      `lib/closet*.js`, `content/adminCopy.js` or an admin class module, however many imports away.
- [ ] A browser test covers: the starting state shows a top outfit and the linen shirt ruled out because the
      morning is under 50°; 44 px targets and no sideways scroll at 400 px; no axe violations; no request beyond
      the site's own files, `/api/auth/me` and `/api/track`.
- [ ] Controls work by keyboard and each change announces one line. Reduced motion is respected.
- [ ] Every drawing's outline or tile has at least 3:1 contrast in both themes (axe does not check SVG).
- [ ] The page says the wardrobe is invented, and that rain, snow and what was worn lately are left out.
- [ ] Wired as a public page: `App.jsx`, `content/pages.js`, `PAGE_NAMES` in `content/stats.js`, a `render.yaml`
      rewrite before `/*`, `_EXACT_PATHS` in `backend/analytics/domain.py`, `RESERVED` in
      `backend/item_slugs.py`, and the tests that pin route lists (`App.test.jsx`, `prerender-lib.test.mjs`).
- [ ] Before merge, Joey confirms that no item, private ones included, has the slug `closet`.
- [ ] `scripts/smoke.sh` checks the page's own prerendered title.
- [ ] Copy goes through `sdlc-writing`. A `frontend/changelog.md` entry is added, and the visual baselines are
      refreshed if Home's "Last shipped" box changed.

Risk: high (a public page and `render.yaml`), so the Gemini final review runs.

### 3. Closet sandbox: links from the shelf tour and Projects

Waits on story 2.

- [ ] `/shelf/how` links to the page from a place that mentions the closet. The intake demo's stop is about
      photographing a shelf, so it is not that place.
- [ ] Projects links to it with a line that says what the closet is.
- [ ] `projects.test.js` and `HowItWorks.test.jsx` cover both links, and the Projects visual baseline is refreshed.

## Ship notes

No migration, secret or new dependency. One new `render.yaml` rewrite.

**Rollback:** reverting the PR leaves the live rewrite in place, and it then serves an empty page with a 200
status until the route is deleted on Render, which needs Joey's OK (`docs/learnings.md`, 2026-12-11). Prefer a
fix forward.

## Smoke check

`/shelf/closet` serves its own title. The rest is covered by the browser test, since smoke reads HTML before any
JavaScript runs.

## Sources

- `backend/closet/domain.py`: `RULES`, `_relax`, `candidates`, `template`, `targets`, `layer_slots`
- ADR 0007 (funnel), ADR 0010 (what-if), ADR 0011 (public chunk check)
- `backend/scripts/record_intake_demo.py`, `frontend/src/pages/IntakeDemo.jsx` (precedent)
- `docs/learnings.md`, 2026-12-07: what a new `/shelf/<x>` page needs

## Open questions

None that block story 1. The weather sentence contains an em dash because the real one does. Changing it
belongs to the closet, not to this page.

## Second opinion

Epic gate, `gemini-4-carbon-medium`, conversation `3805dbb5-d05b-4186-9844-e63bad21a8c6`, 2026-12-23. Verdict: fix
first. All ten findings accepted, #4 in part.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | The failing rule can disagree with the picker when a slot stays short, because only useful loosening steps are recorded | Critical | Accepted: story 1 reads the recorded steps and tests every combination |
| 2 | The JSON could reach the entry chunk through Projects or the search dialog | Critical | Accepted: split modules, plus a check |
| 3 | Prettier and the drift test would fight over the JSON | Critical | Accepted: ignored, as the intake demo's file is |
| 4 | The mockup is not in the repo, and a slug clash cannot be tested | Important | States written here, mockup still the reference; slug check moved to a step before merge |
| 5 | Tests named fields that do not exist; target sources would be computed twice | Important | Accepted |
| 6 | Reuse overstated; import list and wiring files incomplete | Important | Accepted |
| 7 | Smoke cannot see rendered content; visual baselines will move | Important | Accepted: browser test, baseline refresh |
| 8 | Rollback serves an empty 200; SVG contrast unchecked | Important | Accepted |
| 9 | The file is larger than it needs to be | Minor | Accepted: measured at 110 KB raw, 9 KB gzipped |
| 10 | Missing READMEs, links placed without context, "season" is misleading | Minor | Accepted |
