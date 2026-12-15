---
type: plan
status: done
pr: 1150
issue: 1063
epic: 933
kind: feature (public GET, public page, route gates)
mode: auto
---

# Watching: the public Watched diary

## Problem

Story 4 of the Watching epic (#933). #1061 (PR #1139) and #1062 (PR #1147) built the log tables, the writer and the
admin log. Nothing public shows a watched film yet. This story adds a public GET under `/api/public/` and a page at
`/shelf/watched`, showing title, year, watched date and rating only. **Privacy is the point:** `where_watched` (the
service) and `note` never leave the server; a title linked to a private item, or flagged not public, is left out.

Acceptance criteria (issue #1063):

- [ ] a title linked to a private item, or flagged not public, is left out.
- [ ] the new path is in `item_slugs.RESERVED`, the `analytics.py` allowlist, the prerender list and the `render.yaml` rewrite.
- [ ] `smoke.sh` checks the route, with `where_watched` and `note` in `PRIVATE_KEYS`.
- [ ] a changelog entry.
- [ ] (design) matches `mockups/2026-12-14-watched-diary/direction-a-diary-by-month.html` at 400px and desktop, light and dark.

## Design (sdlc-design, auto)

Three directions in `docs/planning/mockups/2026-12-14-watched-diary/` (git-ignored; `index.html` links them):

| Direction | What | Why not / why |
|---|---|---|
| **A: Diary by month** | One reading-width column of dated rows under year and month headings, a "Jump to" months index, text only. | **Chosen.** |
| B: Poster wall | Poster grid under year headings, figures row. | Rejected: the date stops being the structure, depends on `poster_url` quality, needs a non-link poster tile. |
| C: Ledger | Sortable, filterable table with search and Year chips. | Rejected: highest build cost (filter and sort state, a new table pattern), about ten extra tab stops, reads as a database; unneeded at tens of films. |

**My call: A**, because the page is a diary of three fields and A is the one direction where the date carries the
structure; it reuses the `DIARY` / `DIARY_ROW` pattern from Year in review, has the lowest build cost, and the best
screen-reader story (headings by year and month).

Rulings on the designer's open questions (my call, auto):

- **Rating form:** the existing `Rating` mark ("★ 8", `Rating.jsx`: one written form everywhere), not the mockup's five
  stars with half steps. One rating form site-wide beats a new one; the swap is a small visual difference from the mockup.
- **Tab:** "Watched", after Lists in `SpineTabs`. The design-system Names table reserves "Film & TV" for the future
  type; add a "Watched" row there noting the page is a film diary.
- **Credit:** `TmdbCredit` (shared, #1062) once at the page end, only when films are on screen (the page shows TMDB
  poster-free data: title and year come from TMDB, so the credit rule applies); not in the empty, loading or error states.
- **Shelf tagline** stays as is.

Spec: `SpineHeader` band with the new tab, then `PageHeader` (one `h1`, no breadcrumb). Rows are not links (no film
page). Row: day ("Sat 12"), title with release year, rating; `time` carries the ISO date. Months index with counts
sticky beside the list on desktop; on a phone it becomes year links (44px targets). The index comes before the list in
the DOM. States follow `LoadState` and `EmptyState`: loading "Loading…" in `role="status"`, error with the shared
`LOAD_ERROR` words and Try again in `role="alert"`, empty one sentence "No films logged yet." and no action. Themes by
tokens; 700px and 900px breakpoints; 2px accent focus ring. New: the page, the diary list/index pieces. Existing:
`SpineHeader`, `PageHeader`, `LoadState`, `EmptyState`, `Rating`, `TmdbCredit`.

## Decisions (my call, auto)

- **"Seen before" is not shown.** A film rated with no date writes no watch row (#1062) and the diary is dated, so it has
  nothing to sit under. It stays in the admin log and later queue stories. Recorded for the orchestrator.
- **What an entry is:** one row per **finished** watch (`watches.minutes_in IS NULL`) of a **film** title
  (`media_type = 'movie'`). A stopped watch (`minutes_in` set) is not "watched" and is left out. A rewatch is a second
  row; the rating is the title's one rating (null shows no rating). TV is out of scope (story 5+).
- **Visibility rule (the query, in one place):** `watch_titles.is_public IS TRUE` AND (`item_id IS NULL` OR the linked
  item has `is_public IS TRUE`). A title linked to a private item is hidden whatever its flag says. A dangling link
  cannot occur (`ON DELETE SET NULL`); an item deletion makes the title unlinked and it follows its own flag.
- **No migration.** `watch_titles.is_public` already exists (0045).
- **Route:** `GET /api/public/watched` → `{entries: [...]}`. Fields exactly: `title`, `year`, `poster_url`,
  `rating`, `watched_on`, and nothing else; no ids of the log tables, no `where_watched`, no `note`, no `item_id`,
  no `tmdb_id`. (Poster URL is public TMDB image data; the first page build does not render it but the field is
  allowed for a later thumb.) Newest first, then title. Loader in a new module `backend/public_watched.py`; the route
  in `public.py`. Outside the public-next cache; no revision triggers.
- **Privacy is enforced by the response model**: a Pydantic model with only those five fields, plus `extra` never
  added; tests also assert on the raw JSON text.
- **Gates (new path `watched`):** `item_slugs.RESERVED` gets `watched`; `analytics.py` allowlist gets `/shelf/watched`;
  prerender list (route with title `Watched · My Shelf`, the head pattern of `/shelf/taste`); `render.yaml` gets one
  static rewrite rule `/shelf/watched` → `/shelf/watched/index.html` and **nothing else in render.yaml changes** (no env
  var, secret or setting; any such need is an always-stop). `scripts/smoke.sh`: `GET /api/public/watched` is 200, body
  has an `entries` array, and no key matches `PRIVATE_KEYS`, which gains `where_watched|where|minutes_in|seen_before`
  alongside `note` (already there; confirm `where_watched` is added). The prerendered `/shelf/watched` title is also
  checked like `/shelf/taste`.
- **Smoke check that pins output:** this PR changes the prerender list and adds a title; the smoke checks added here
  are the pins (`<title>Watched · My Shelf</title>` and the route). No existing pinned title changes.
- **Changelog** entry under 2026-12-14 (public, plain words, links `/shelf/watched`).

## Privacy tests (the story's centre)

Backend, real database (`tests/test_public_watched.py`):

1. the response JSON text contains neither `where_watched`, `where`, `note`, `minutes_in`, `item_id`, `tmdb_id`, nor the
   strings of a seeded note and seeded service (seed a watch with `where_watched='prime'` and `note='secret note'`).
2. every entry's key set equals exactly `{title, year, poster_url, rating, watched_on}`.
3. a title with `is_public = false` is absent.
4. a title linked to a private item (`items.is_public = false`) is absent even with `is_public = true`.
5. a title linked to a public item is present; an unlinked public title is present.
6. a stopped watch (`minutes_in` set) and a seen-before title (no watch row) are absent.
7. a rewatch gives two rows, newest first; a show (`media_type = 'tv'`) is absent.
8. the route needs no auth (200 without a token) and `tests/test_rest_response_models.py` / any public-route pin still pass.
9. `item_slugs.RESERVED` contains `watched` (`test_item_slugs.py`); analytics allowlist test for `/shelf/watched`.

Frontend: the page renders title, date and rating only (a fixture carrying extra fields renders none of them); states;
e2e a smoke of the page with the API mocked. `prerender-lib.test.mjs`, `check-entry-chunk` pins, `App.test.jsx` follow
the Taste Match precedent (commit bda7404f lists every file a `/shelf/*` page touches).

## Plan

1. **Backend:** `public_watched.py` loader and model, route in `public.py`, `RESERVED`, analytics allowlist; privacy tests (TDD).
2. **Frontend:** page `Watched.jsx`, helpers, content, route in `App.jsx`, `SpineTabs` tab, `pageTitles`, `pages.js`,
   prerender list and test, entry-chunk pins, `TmdbCredit` use; tests; e2e; design-system Names row.
3. **Gates:** `render.yaml` rewrite rule only, `smoke.sh`, changelog, README mention if the repo lists public routes.
4. **Docs index** and review.

## Smoke check

`scripts/smoke.sh`: `GET /api/public/watched` is 200 with `entries`, no `PRIVATE_KEYS` key (now including
`where_watched`, `note`); `/shelf/watched` prerendered title. Pinned routes/titles changed: none existing.

## Second opinion

Plan gate: skipped (quota, resets 08:24Z).

Final review (Gemini, B-tier: data access and `render.yaml`): skipped (quota, resets 08:24Z; checked at 06:14Z).

## Review record

Opus whole-branch review (privacy hunt for field and item leaks): no private-field leak and no private-item leak found.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Every logged film goes public on deploy (`watch_titles.is_public` defaults true; nothing in the admin can set it) | Important | accepted and fixed: `PATCH /api/watch/titles/{id}` (admin) sets `is_public`, `POST /api/watch/log` takes an optional `is_public`, and the admin log page has a Public / Private chip in the form and a per-row toggle (the coordinator's ruling: fix before merge) |
| 2 | README did not list the page or the route | Important | accepted: both rows added |
| 3 | Docstring named a missing `_VISIBLE` | Minor | accepted: the condition is now `_VISIBLE` |
| 4 | No test for a not-public title linked to a public item | Minor | accepted: test added |
| 5 | Route docstring said "uncached" though the public-read Cache-Control applies (a hidden title may show a few minutes) | Minor | accepted: reworded |
| 6 | Seen-before test never set `seen_before` | Minor | accepted |
| 7 | Watched tab always shown, unlike Lists and Comics | Minor | noted: the page is live-only with no snapshot to gate on; plan call |

Opus scoped re-review of the visibility addition (route, payload, admin control): no leak, auth and lock order correct.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| R1 | Choosing Public on a film that opened Private sent nothing | Medium | accepted and fixed: the body carries `is_public` only when the chip changed from its opening state (never always-send: the log shows only 25 entries) |
| R2 | A film outside the loaded log opens on Public though it may be private | Low | noted: nothing is sent unless the chip is changed, so no leak; a "keep as is" state is a follow-up |
| R3 | Two toggles in flight could re-enable the wrong button | Low | accepted and fixed: pending clears only for its own film |
| R4 | A toggle dismisses the Undo line; Undo does not restore the flag | Low | noted |
| R5 | Test gaps (disabled while pending, linked-disc PATCH, a test name) | Low | accepted and fixed (the 409 re-link path not covered) |
| R6 | A film made private can stay on the public page a few minutes (public cache) | Info | accepted: the admin status line says so |
