---
type: plan
status: done
pr: 1325
issue: 1299
epic: 1289
kind: UI / UX (one public page, static data only)
mode: auto
---

# Closet sandbox: the page at /shelf/closet (#1299)

Story 2 of `2026-12-23-closet-sandbox-design.md`, which had its plan gate (mockup `d-chosen.html` chosen,
epic gate second opinion). The acceptance criteria are on #1299. Stacked on #1314, which holds
`frontend/src/content/closet-sandbox.json`; this story does not change that file or its generator.

## Task 1: words and data access

Files (all new): `frontend/src/content/closetSandbox.js` and its test, `frontend/src/lib/sandbox.js`
(`// @ts-check`) and its test. Test first.

- `content/closetSandbox.js`: `CLOSET_SANDBOX_PATH = '/shelf/closet'` and every visitor-facing word, as
  strings or small functions over values passed in. No JSON import and no rule number: `pages.js`, the
  prerender and site search can load it in plain Node.
- `lib/sandbox.js`: pure, takes the parsed file as an argument (no JSON import). Turns (file, day) into what
  the page draws: sentence, three outfits, the five slots in order with their rows, loosened rules, the
  layer reason, and the temperature stepping that keeps the afternoon at or above the morning. Formality
  widening is found by comparing a block's `formality` with `constants.occasion_formality`. Also the two
  drawing colours (outline, detail) from a piece's hex. Not named `lib/closet*.js`, which the page is
  forbidden to reach.

## Task 2: the page

Files (new): `frontend/src/pages/ClosetSandbox.jsx` and its test, `frontend/src/features/closet-sandbox/*`
(drawings, piece card, temperature stepper, outfit strip, controls with the phone dock, their tests),
a public `*Classes.js` if the class strings need one. May edit `components/*Classes` collision lists
only as the tests require.

- Matches the mockup: starting state 40° and 60°, office, no bike; states picked, ranked, ruled out, not
  needed, rule loosened, each a word and a border style; one `role="status"` line per change; controls dock
  to the bottom edge at 900px and under; 44px targets; `PageHeader`, the site's card, button and chip looks.

## Task 3: wiring and guards

Files: `App.jsx` and `App.test.jsx`, `content/pages.js`, `content/stats.js`, `render.yaml` (one rewrite
before `/*`), `scripts/prerender-lib.mjs` and its test, `scripts/check-entry-chunk.mjs` and its test,
`scripts/smoke.sh`, `backend/analytics/domain.py`, `backend/item_slugs.py` and the backend tests that pin
them, `README.md`, `docs/design-system.md`, and any other list test the new files must
join.

- `ClosetSandbox` joins `PUBLIC_CHUNKS`. A source test forbids it from reaching `lib/api.js`,
  `lib/closet*.js`, `content/adminCopy.js` or an admin class module, however many imports away.
- The entry check fails if the JSON reaches the entry chunk, or if no chunk carries its markers (a blind
  guard). A test fails if `SearchDialog` can reach the JSON.

## Task 4: browser test

Files: `frontend/e2e/closet-sandbox.spec.js` (new), plus any e2e route list the page belongs on.

- Starting state shows a top outfit and the linen shirt ruled out because the morning is under 50°; 44px
  targets and no sideways scroll at 400px; no axe violations in both themes; no request beyond the site's own
  files, `/api/auth/me` and `/api/track`; keyboard operation and one status line per change.

## Left out, on purpose

`frontend/changelog.md` and Home's visual baselines: #1319 changes both, so the entry is in the PR body and
is added at rebase. Links from the tour and Projects are story 3. The weather sentence is shown as the file
has it (#1316).

## Risk

High: a public page, a `render.yaml` rewrite and a public-path list. Rollback leaves the live rewrite
serving an empty 200 until the route is deleted on Render (design, Ship notes).

Before merge, the owner confirms that no item, private ones included, has the slug `closet`.

## Second opinion

Final review, `gemini-4-neon-high`, on the branch diff. The first call (conversation
`f5c1f51d-aef9-49f6-b7bc-db7c45be939c`) returned nothing: a denied shell command ended its turn (tooling
defect). The second, told to use file tools only, is conversation `a896e749-8a2b-4937-b172-686f9235e361`.
Verdict: fix first.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | The status line never says the temperature a stepper set | Important | Accepted: the line now starts with the day's settings |
| 2 | On a phone a tapped control docked the panel open over the page | Important | Accepted: opens only for a focus-visible control |
| 3 | A resize while docked held too short a place | Important | Already fixed in 1ac93ba2; the diff it read was older |
| 4 | The bundle guard looked only at the entry chunk | Important | Accepted: other public chunks are checked too |
| 5 | "Ruled out: season" shows a rule's internal name | Important | Rejected: it is the chosen mockup's wording |
| 6 | The coat line does not name the 35° bound | Important | Rejected: it is the chosen mockup's wording |
| 7 | The slot headings had no h2 of their own | Important | Accepted: a hidden "Wardrobe" heading |
| 8 | A hatched tile painted its fill twice | Important | Accepted |
| 9 | The page loaded all of the shelf copy for one name | Minor | Accepted |
| 10 | Chips are under 44px from 701 to 900px; no `frontend/CLAUDE.md` note | Minor | Noted: 44px is required at 400px; the note was left out |

