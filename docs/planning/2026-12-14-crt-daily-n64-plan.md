---
type: plan
status: done
pr: 1132
issue: 855
epic: 820
kind: ui
mode: auto
---

# 3D bedroom: CRT Daily fallback and N64 filter

## Problem

In `/shelf/3d` the CRT shows colour bars when no game is `active`, and the N64 only zooms. Epic #820's design
(`docs/planning/2026-12-10-shelf3d-interactivity-design.md`, D2, story 3) decided: with nothing playing the CRT shows
the Daily card and a click opens `/daily`, and the rail says "Nothing on; today's Daily" with the link; zoomed on the
N64, the rail offers "Show N64 games", which sets the existing `platform` filter (`'Nintendo 64'`).

## Scope

In: a Daily card painted on the CRT when nothing is playing and the Daily pool is not empty; a click on it opens
`/daily`; the rail's TV note; a stage action on the TV zoom ("Open today's Daily", a link); a stage action on the N64
zoom ("Show N64 games", a toggle on the `platform` filter); the same two in the text twin (`RoomFacts`); READMEs and a
changelog bullet. Out: a platform family filter (no data field), the day number on the card, time-of-day (#856), any
route, prerender or backend change.

## How it works today (verified)

- `CrtScreen.jsx`: `activeGame(items)` is the first `status === 'active'` game; `paintScreen` paints
  `paintNowPlaying` or `paintIdle` (bars). Pointer handlers exist only while `clickable` (a game, matched by the
  search); otherwise a click falls through to `onPointerMissed` (deselect).
- In the whole-room view the TV hit proxy (`HitProxies`) sits over the CRT, so a click there zooms to `tv`; the CRT's
  own click lands when zoomed on the TV, and on a staged (no rail) canvas, where proxies are off.
- `RoomRail` notes: TV `nowPlaying(title)` or nothing; N64 `inConsole(title)`. A note is text inside a button, so it
  cannot hold a link.
- `Shelf3D.jsx` zoomed bar (`railed && target != null`): Back, `LampToggle` (#854), and on `board` a
  "Open the overview" link (`Button render={<Link/>}`): the stage-action pattern this story copies.
- `RoomFacts` (the text twin, shown when the rail is not) has rows Now playing, In the console, Tally board (with an
  Overview link).
- `RoomStrip` shows the Daily link only when `dailyPool(items).length > 0`.
- `useGamesShelf` holds `filters` (with `platform: string|null`) and `setFilters`; the URL carries `platform`.
- `PRESSED_FILL` (`shelfClasses.js`) is the shelf's toggle look, used by `LampToggle`.

## Decisions (my call, auto)

- **Daily only when it can be played.** The CRT shows the Daily card, and the rail, facts and stage offer it, only
  when `dailyPool(items).length > 0`, the same rule as `RoomStrip`'s Daily link. With an empty pool the bars stay.
- **The card.** An original layout in the "now playing" palette, painted by a pure `paintDaily(g)`: a mini 4 × 6
  board of blocks (the Daily's columns and six guesses, a few lit) on the left; on the right the kicker
  "TODAY'S DAILY", the title "Guess the game in six" and the caption "DAILY GAME". No day number (no date logic in
  the canvas, nothing to repaint at midnight). Words live in `content/shelf3d.js` (`shelf3dCrt`). No mockup: D2
  settled the behaviour and the card is a small canvas texture checked by screenshot.
- **The click.** `CrtScreen` takes `onDaily`; idle with a pool and `onDaily`, the screen gets the pointer cursor and a
  click calls it (drag guard `delta > 4` kept). A search does not disable it (the card is not a game). The page
  passes a stable `useCallback(() => navigate(daily.path))` through `RoomScene` → `RoomProps` (the scene is
  `memo`ed and `ShelfBody` re-renders on every hover), and only where a click on the screen means "open it": no
  case selected, and either zoomed on the TV (desktop) or a staged canvas (no rail). Elsewhere (the whole room with a
  sheet open, where a click on empty space dismisses it; another zoom target) it is `undefined`, so the screen takes
  no click and a click falls through to `onPointerMissed` as today. (Gemini #1.)
- **The rail's link.** The TV note becomes "Nothing on; today's Daily" (text). The link is a stage action on the TV
  zoom, "Open today's Daily" → `/daily`, beside Back and the Lamp toggle, exactly as the board's "Open the overview".
  This keeps the rail a `nav` of buttons (no link nested in a button) and gives the keyboard a route.
- **N64 as a toggle.** On the N64 zoom the bar shows "Show N64 games", a toggle button (`aria-pressed`, `PRESSED_FILL`)
  that sets `platform: 'Nintendo 64'` and, pressed again, clears it. A toggle keeps focus in place (a button that
  disappears on press drops focus to the body) and shows the filter's state. It shows only when an owned game is on
  the N64. The camera does not move.
- **N64 filter update.** `setFilters({ ...shelf.filters, platform: pressed ? null : N64_PLATFORM })`, as
  `FilterChips` does, so every other key keeps its value and `filtered` clears when the platform does. The camera
  stays on the console: the result bar above the stage (`aria-live`) and the list say what changed. (Gemini #4, #7.)
- **Text twin.** `RoomFacts` takes `daily` and `n64` (`{ pressed, onToggle } | null`): with no Playing game and a
  pool, the Now playing row reads "Nothing on;" and a link "today's Daily"; the In the console row gets the same
  "Show N64 games" toggle. The facts are where phones and narrow windows get both.
- **Platform constant.** `N64_PLATFORM = 'Nintendo 64'` in `content/shelf3d.js` beside the words (the string is
  already the data's exact value; `platformLine` keeps its own literal).

## Smoke check

None changes (no new route, title or public field).

## Plan

1. **CRT Daily card.** `paintDaily` and `shelf3dCrt` words; `CrtScreen` paints it when idle with a non-empty pool,
   bars otherwise; `onDaily` click and cursor; `RoomProps` and `RoomScene` pass `onDaily` through. Tests
   (`CrtScreen.test.jsx`): `paintDaily` writes the three lines; idle + pool + `onDaily` → click calls it, cursor on
   hover; idle + empty pool → no handlers (as today); a Playing game → select, not `onDaily`; drag ignored.
2. **Rail, stage actions, text twin.** `RoomRail` `daily` prop → TV note; `Shelf3D` computes `dailyReady`
   (`dailyPool(roomItems)`), `hasN64`, the N64 toggle state from `shelf.filters.platform`, passes `onDaily`; stage
   actions on `tv` (idle + pool) and `n64` (has N64); `RoomFacts` rows. Tests: `RoomRail.test.jsx` (note),
   `RoomFacts.test.jsx` (Daily link, N64 toggle pressed state and click), a page test (`Shelf3DCrtN64.test.jsx`:
   the TV zoom link only when idle with a pool, the N64 toggle calls `setFilters` with the platform and clears it,
   absent elsewhere, `onDaily` reaches the scene and navigates).
3. **Docs, changelog, e2e.** `shelf3d/README.md` rows for `CrtScreen`, `RoomProps`, `RoomScene`, `RoomRail`,
   `RoomFacts` and the Board note; `frontend/changelog.md` bullet under the newest heading; `docs-index.py write`.
   e2e in the `3d` shard of `admin-site.spec.js`, which already adds seven N64 games and has no `active` game: the
   TV note, the TV zoom's "Open today's Daily" link, and the N64 zoom's toggle changing the result count and
   `aria-pressed`. Screenshots of the idle CRT (`?at=tv`) in both themes, the N64 bar, and the phone facts.

Ship notes: no backend, no migration, no route, no visual baseline for `/shelf/3d`.

## Second opinion

Plan gate · Gemini (Antigravity `agy`) · conversation `1c71741d-4233-4367-8e19-f001696e34f0` · verdict "fix first".

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | The idle CRT's click could navigate away where a click means "dismiss the sheet" or on another zoom | Critical | **accepted:** `onDaily` only with no selection and on the TV zoom or a staged canvas (Decisions, The click) |
| 2 | An inline `onDaily` defeats `memo(RoomScene)` on every hover | Critical | **accepted:** `useCallback` (was the intent; now written down) |
| 3 | Paint effect misses the pool changing; `dailyPool(undefined)` throws | Important | **accepted:** `daily` is in the effect's deps and `items ?? []` guards it; a test rerenders from no pool to a pool |
| 4 | `setFilters` must spread the current filters | Important | **accepted:** spread, as `FilterChips`; a test checks other keys survive both ways |
| 5 | Facts toggle hidden when no N64 game has a cover; tap size; `playing && daily` precedence | Important | **accepted** in part: 44 px target on the facts toggle and precedence tests in rail and facts. **noted:** with N64 games but none with a cover there is no cartridge row and no facts toggle (every N64 game today has a cover; the toolbar's platform chips still filter) |
| 6 | e2e is hedged though the `3d` shard has N64 games and no Playing game | Important | **accepted:** concrete e2e in Task 3 |
| 7 | Little sighted feedback on the N64 zoom; no explicit CRT screenshot step | Important | **accepted** the screenshot step (Task 3). **rejected** moving the camera: D2 has the toggle set the filter; the result bar above the stage is `aria-live` and the list follows |
| 8 | INDEX regeneration, README rows for `RoomProps`/`RoomScene`, page-test coverage | Minor | **accepted** (Task 3, Task 2 tests) |
| 9 | Straight apostrophes in the copy | Minor | **rejected:** `content/shelf3d.js` already uses `’`; the plan prose only quotes it plainly |

## Finish review

**Opus whole-branch review:** no Critical or Important findings. Minor, all **accepted:** a test for the "no case
shown" gate; the stable-callback test now re-renders after a real change; imports grouped. One claim **rejected:** it
said the e2e fixture has no Playing games, but `e2e/fixtures/snapshot/items.json` has four `active` games, so the e2e
mapper that puts them back is needed.

**`/code-review high`:** the idle CRT kept its Daily click under the want list's bottom sheet (Important, **accepted:**
`!wantOpen` in the gate, with a test); the facts toggle depended on a covered N64 game (nit, **accepted:** the console
row shows with the toggle alone); `N64_PLATFORM` replaces the literal in `cartridgeGame` and `platformLine` (nit,
**accepted**); the CRT has no keyboard path to the Daily (nit, **noted:** by design, the facts link and the TV zoom's
link are the keyboard routes).

**Gemini final review** (B-tier: 5+ code files) · conversation `ab5450b5-008d-4909-b57e-f1727780abae` · verdict "fix first".

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Daily click armed under the want sheet and in a staged canvas's shelf view | Important | **accepted:** `!wantOpen` (page) and no `onDaily` in the shelf view (`RoomScene`) |
| 2 | No test for the selection and whole-room gates | Important | **accepted:** tests for whole room, a shown case (desktop and staged) and the want sheet |
| 3 | The clear-filter test could not catch a wiped sibling filter | Important | **accepted:** mounts with `status: 'finished'` and expects it kept |
| 4 | `onDaily` forwarding through `RoomProps` untested | Important | **accepted:** `RoomProps.test.jsx` captures the CRT's props |
| 5 | Facts toggle `h-8` vs `min-h-11`, inline indent, no wrap | Minor | **accepted:** `h-auto min-h-11`, a wrapping flex value, a class assertion |
| 6 | Zoomed bar can overflow with three buttons | Minor | **accepted:** `right-3 flex-wrap`, pointer events only on the buttons |
| 7 | Two imports from `shelfClasses.js` | Minor | **accepted** |
| 8 | e2e misses the Daily link leaving and the count returning | Minor | **accepted** |
| 9 | README `CrtScreen` row contradicts itself; `Takes` lists stale | Minor | **accepted:** edited inline |

Screenshots (desktop 1280 dark and light: TV zoom with the Daily card, N64 zoom with the toggle pressed, whole room;
phone 390: room and the facts) were checked by eye: the card reads through the CRT shader in both themes.
