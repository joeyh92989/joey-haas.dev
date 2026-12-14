---
type: design
status: planned
kind: UI / UX (public pages, static data only)
mode: gated
---

# Snapshot-powered shelf features (epic #822, spike #823)

Decisions from spike #823's desk research and a read of the live public snapshot
(`https://joey-haas.dev/snapshot/items.json`, 2026-12-10). The card-rendering prototype is
story 4, per the planning call on 2026-12-10. Line numbers are from `main` at `ef17ed80`.

## What exists

- `items.json` is `PublicItemOut` (`backend/public.py:112-177`), written verbatim by
  `scripts/fetch-snapshot.mjs`: rating, favorite, finishes (dated), tags (`{group, tag}`),
  platform, year, community_score, time_to_beat_hours (IGDB estimate), take. No playtime,
  no play days (those are the live diary only).
- **Live numbers (2026-12-10):** 109 games, 59 rated, tags per game mostly 2-4 (1 with none,
  11 with one); groups play_style 211, setting 93, tone 39; **0 published takes**; 8 games
  with a 2026 finish.
- `/shelf/year/:year` (`YearInReview.jsx`, logic in `lib/yearInReview.js`) is prerendered and
  paints from the snapshot; "Days played" comes from the live diary.
- Daily: `DAILY_EPOCH` fixed, rendezvous pick per day (`daily.js`), `daily:v1` holds the
  streak; `recordOutcome` always writes `lastDay = day`, so replaying a past day through it
  would wreck the streak.
- OG cards are build-time (opentype.js + sharp). The page loads Source Serif 4 at 500 only.
  No client-side canvas export exists. `check-entry-chunk.mjs` guards the entry chunk and
  public chunks' admin imports; it has no size budget.
- A new `/shelf/<x>` page needs `STATIC_PAGES`, a `render.yaml` rewrite before `/*`,
  `analytics.py` `_EXACT_PATHS`, `item_slugs.RESERVED`, and `PUBLIC_CHUNKS`
  (`docs/learnings.md` 2026-12-07). A new public field must miss smoke's `PRIVATE_KEYS`
  (`recommendation*`, `note`, `snapshot`…).

## Decisions

### D1. Year in Review gets a highlight strip from snapshot data only

Top finishes (rating, then favourite, then date), favourite tags across the year's
finishes, the year's biggest game by IGDB time-to-beat (labelled as an estimate, not
"longest playthrough": no playtime is public), and the existing live days-played figure.
"Best one-line takes" waits until takes are published (0 today): the strip shows takes
only when the year's finishes have them. Ships first, while it is December.

### D2. Taste Match is a pure weighted-Jaccard over curated tags

- Weights: play_style 1.0, setting 0.7, tone 0.5 (play_style has the most words, tone the
  fewest; tune in tests).
- sim(a, b) = Σ w over shared tags ÷ Σ w over the union.
- Overlap score = mean pairwise sim of the visitor's 3-5 picks, as a percentage.
- Recommendations: rated, owned, tagged games not picked; ranked by sim to the picks'
  combined profile, then rating, then title. Top 3, each with the shared tags as the
  "why". Games with no tags never appear.

`lib/tasteMatch.js`, pure, unit-tested. Page `/shelf/taste`; picks live in the URL
(`?picks=slug,slug`) so a result can be shared. No API call. Field names avoid
`recommendation*` (smoke).

### D3. Library Cards are drawn with Canvas 2D in a lazy chunk

SVG-as-image cannot rely on the page's `@font-face`; Canvas 2D can, after
`document.fonts.load`. Serif at 500 (the only weight loaded). Colours from the tokens
(read with `getComputedStyle`, so the card matches the current theme). Two cards: a game
card (cover, title, rating, tags, take when present) and a year card. A shelf-list card is
left out: it duplicates the year card with less to say. **Risk:** IGDB covers must allow
CORS or `toBlob` throws on a tainted canvas; story 4 checks this and falls back to a
coverless card.

### D4. Daily gets a practice archive; Higher/Lower is deferred

`/daily?day=YYYY-MM-DD` (past days back to `DAILY_EPOCH`) plays that day's pick with
results in a separate `daily:archive:v1` store. It never calls `recordOutcome` on
`daily:v1`; the streak is untouched and the page says "practice". Past answers are
recomputed from today's pool and can differ from the original day's if the pool changed;
the archive records the answer it showed once played, and labels days before a pool
change honestly ("practice puzzle for this date"). Higher/Lower is filed `deferred`: a
second mode with new copy and no change to the daily habit.

## Stories (sub-issues of #822, in build order)

1. **Shelf playful: Year in Review highlight strip** — D1 in `lib/yearInReview.js` +
   page; tests for ordering and the takes-absent case. Changelog entry.
2. **Shelf playful: Taste Match scoring** — `lib/tasteMatch.js` with tests (weights,
   no-tag games, determinism).
3. **Shelf playful: Taste Match page** — `/shelf/taste`, picker over owned games, URL
   picks, result; the new-route checklist (STATIC_PAGES, render.yaml, analytics, RESERVED,
   PUBLIC_CHUNKS); e2e and a11y. Changelog entry. Waits on 2.
4. **Shelf playful: prototype Library Card rendering** (prototype) — Canvas 2D card with a
   real IGDB cover in both themes: CORS result, font load, chunk size. Decides the cover
   fallback.
5. **Shelf playful: Library Card downloads** — "Save card" on item pages and the year
   page. Changelog entry. Waits on 4.
6. **Shelf playful: Daily practice archive** — D4, with tests proving `daily:v1` is
   untouched. Changelog entry.
7. **Shelf playful: Daily Higher/Lower** (`deferred`).

## Ship notes

No backend change, no migration. Story 3 adds a public route (render.yaml rewrite, analytics
path, reserved slug): name the smoke title check in its plan. Story 1 changes
`/shelf/year/2026`, which has visual baselines only if one exists (check in the PR).

## Smoke check

Story 3: `/shelf/taste` returns the page's own `<title>`, not the SPA shell's.

## Prototype findings (#862)

Built `frontend/src/lib/libraryCard.js` (the real module, unused until #863) and drove the
built site with Playwright (Chromium) against real snapshot games (Dredge, High on Life,
Grand Theft Auto: The Trilogy) in both themes. Canvas 2D works; nothing needed a fallback
to another approach.

1. **CORS works.** `toBlob` succeeds with an IGDB `t_cover_big` cover drawn. The loading
   code is `const img = new Image(); img.crossOrigin = 'anonymous'; img.src = url`
   (`crossOrigin` before `src`). Control: the same image loaded without `crossOrigin`
   taints the canvas and `toBlob` throws `SecurityError`. Cache order was tested both
   ways: with the item page loaded first (its `<img>` has no `crossOrigin` and the same
   `cover_url`) the card still came out untainted, because Chromium refetches the URL
   with CORS (the network log shows the second request). No cache-busting query and no
   different size are needed. Cover URL: use the item's `cover_url` as stored. Only
   Chromium was tested; if Safari or Firefox taint, the coverless fallback covers it.
2. **Font.** `await document.fonts.load('500 64px "Source Serif 4"')` before drawing, the
   family read from `--font-display` (first family of the stack, unquoted). Mono and sans
   are loaded the same way. The serif title rendered in Source Serif 4 (not Georgia) in
   both themes. `load()` is needed even on item pages: the `@fontsource` faces use
   `unicode-range` and only load once something uses them.
3. **Colours** are read with `getComputedStyle(document.documentElement)` at draw time:
   `--bg`, `--surface`, `--sunken`, `--text`, `--text-2`, `--accent`, `--accent-ink`,
   `--accent-text`, `--line-card`, `--rating`, plus `--font-display`, `--font-sans`,
   `--font-mono`. Dark and light PNGs both follow the theme.
4. **Chunk size.** Imported with `import()` from a throwaway caller (reverted): 4.0 kB
   raw, **1.9 kB gzip**. The entry-chunk guard (`check-entry-chunk.mjs`) stays green.
   With no importer the module is tree-shaken out of the build.
5. **Coverless fallback: the title set large (serif 500, up to four lines) on an `--accent`
   panel in `--accent-ink`,** same frame, meta, rating and footer as the cover card. It is
   used when there is no `cover_url`, the image fails to load (a 404 was tested), or
   `toBlob` throws. `renderLibraryCard` does this itself: it retries on a fresh canvas.
6. **Size: 1080x1350 (4:5).** Fills a phone screen without cropping, is the common
   social portrait ratio, and the 3:4 game cover (480x640) sits in it with room for the
   title, meta and tags. PNGs are 0.5 to 0.7 MB with a cover (about 80 kB coverless);
   drawing takes about 60 ms.

Notes for #863: long titles are cut to two lines with an ellipsis (cover) or four
(coverless); the footer slug is cut to fit. The prototype draws no take: the snapshot has
none for any game today, and the module wraps `item.take` to two lines when present. The
year card is still to design; it can reuse `wrapText`, `readTheme`, `loadCardFonts` and
the frame. Scope of #863 does not change.
