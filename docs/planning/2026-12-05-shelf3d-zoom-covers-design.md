---
type: design
status: superseded
superseded_by: 2026-12-06-shelf3d-bookcase-design.md
kind: UI/UX
mode: auto
---

# 3D shelf: zoom, covers out, and parity with the cards view

> Superseded by `2026-12-06-shelf3d-bookcase-design.md`: the cover wall is gone; the bookcase slide, pick and sheet replace it.

Epic #708. A follow-up to the cozy room (`2026-12-05-shelf3d-cozy-room-design.md`),
before its launch story (#746).

## Problem

Joey's feedback after trying the cozy room on his phone (2026-12-05):

1. "We need some of that zoom functionality in the full screen/laptop. It would be
   cool if you could zoom into various sections that are dynamic."
2. "Tighten up the N64 cartridge so it's the last N64 game I played and it actually
   looks like a cartridge with the curve. Set the default for now to Body Harvest."
3. "The 3D shelf needs to be a visual replacement for cards... the features that
   exist in cards need to exist in 3D... It must be clear though what's each."
   Joey's summary: "we have the 'fun' view and the basic view; both are the same data
   modelled differently." The cards view stays.
4. "I also don't really like spines, it's confusing."
5. "Moving from 3D to cards makes the view jump abruptly."
6. "We are getting close, the 3D view is really cute/pretty, we just need to harden."

## Scope

**In**

- Desktop zoom: a rail beside the stage listing every camera target. The targets are
  All games, one per platform run on the bookcase (computed from the data), TV, N64,
  Switch dock, snow scene, rug build and tally board. Entry is from the rail or by
  clicking the thing in the room. Exit is Back to the room or Escape.
- The cover wall: a games section lifts its cases onto three ledges in front of the
  dimmed room, covers facing the camera, a page at a time. Each cover gets a tag, and
  favourites and upcoming games get stickers. Hovering shows a card, and clicking
  opens the drawer.
- Parity with the cards view, where every card feature gets a room counterpart (the
  table below). This adds the tally board and a strip under the stage.
- The N64 cartridge: a real cartridge silhouette, showing the most recently played
  N64 game, with Body Harvest as the fallback.
- The switch between cards and 3D: no scroll jump, state carried in the URL, a
  cross-fade, and the poster holding the stage while it loads.
- Hardening found on the way: the cards page shows the 3D chip even when the flag is
  not `'on'` (`Games.jsx:291`).

**Out**

- A phone redesign. The #745 stages and pick bar stay as shipped. The rail does not
  appear on staged (phone) layouts in this round.
- The Overview charts inside the room. The tally board links to them.
- Wheel zoom, orbit controls, free camera.
- Deleting the old toon scene (the follow-up with #720).

## Mockup (the spec)

Folder: `mockups/2026-12-05-shelf3d-zoom-cart/` (gitignored). Review page for Joey:
https://claude.ai/artifact/BuHbbr4zUJut4D7zH93iFY

- **Chosen: `a.html`, rail and cover wall.** Shots are `shots/a-{1280,1440}-{dark,light}-{room,wall-switch,n64-cartridge}.png`
  plus the other targets in `shots/a-1280-dark-*.png`.
- **Cartridge:** `cart.html`, `shots/cartridge.png`.
- **Switch storyboard:** `transition.html`, `shots/transition-storyboard.png`.
- **Rejected:**
  - B, crates on the floor (`b.html`): only the front cover of each crate shows whole,
    which is the spine problem again.
  - C, the bookcase turns covers out (`c.html`): 18 a page, so most of the
    collection is always hidden.
- **Framing numbers, mapping tables and watch-outs:** the folder's `README.md`.
  - "Mockup shortcuts the build must not copy": finding cases through `userData`,
    driving a case by rewriting its `home`, DOM tags over the canvas, loading all 109
    covers at once.
  - "A shown case needs a frame at least 4.4 tall."
  - "The depthless glow layer washes over the wall; keep the key light off-axis."

The mockup was picked by the designer under auto mode; Joey has the review page and
can redirect before or during the build.

### Cards feature to room counterpart

| Cards view | In the room |
|---|---|
| Cover, title | The case, cover out, on a ledge, with the title under it |
| Number | Under the ledge on covers 100 px and up; hover card; drawer |
| Status mark and word | The mark on the tag at every size; the word at 100 px and up, in the hover card and drawer |
| Rating | The number after the mark on the tag |
| Year, creator | Hover card; drawer |
| Favourite heart | A heart sticker on the case's top corner |
| ×N replays | On the tag after the rating |
| Format marks | "Key" or "Code" on the tag; the full words in the hover card |
| Upcoming ribbon | A ribbon across the case's upper corner |
| The card is a link | Click or Enter brings the case forward and opens the drawer, whose button goes to the game page |
| Now Playing | The CRT and the easel; the TV is a zoom target with "Show the game" |
| Figures (owned, finished, finished this year) | The tally board on the right wall, also a zoom target; the rail repeats the numbers as text |
| Search, filters, sort, count, Clear | The same toolbar |
| Dim finished | Finished covers dim on the wall, and the hovered one lights |
| Poster size | Dropped: the camera's distance is the size |
| Overview charts | "Open the overview" on the tally board and in the strip |
| Tonight, Daily, Overview links; catalogue freshness | The strip under the stage |
| Loading skeleton | The poster in the stage's fixed-ratio box, and the canvas fades in over it |
| Empty state | "No games match. Clear" on the stage |

## Solution

```mermaid
flowchart LR
  Rail[RoomRail DOM] -->|setTarget| Zoom[zoom target: useStage]
  Click[click a hit proxy] -->|setTarget| Zoom
  Esc[Escape / Back] -->|clear| Zoom
  Zoom --> Cam[RoomCamera: goal = TARGETS id]
  Zoom -->|games section| Wall[CoverWall: cases to ledges]
  Data[ordered items] --> Sections[sections.js: platform runs]
  Sections --> Rail
  Sections --> Wall
  URL[URL: q, status, platform, tag, want, sort, dim, at, game] <--> Page[Shelf3D / Games]
```

- **Zoom targets** extend the #745 stage controller. A `target` joins `view`, and
  `RoomCamera` picks its goal as `TARGETS[target] ?? (inShelf ? shelfView : viewFor(aspect))`.
  It calls `startMove` whenever the goal key changes, so the 0.85 s ease and the
  reduced-motion cut come for free. Targets live in `room/targets.js`, using the
  framing table from the mockup README, recomputed from the real bookcase plan where
  a target depends on it.
- **Sections** (`room/sections.js`, ported from the mockup's `shared/sections.js`):
  - Runs of 6 or more games on one platform become sections.
  - Short runs pool as "Mixed".
  - Otherwise it falls back to the top, middle and bottom shelf.
  - In the room the bookcase stands in platform order first and the page's sort
    second, so the runs exist whatever the sort. The cards view keeps its sort as is.
- **The cover wall:**
  - The section's cases move from their shelf slots to ledge slots in front of the
    room, through per-instance matrices on the existing instanced meshes, not new
    meshes.
  - The room dims and blurs, reusing the shown-case idiom.
  - Covers come from one cover atlas per page, loaded lazily through the existing
    cover cache.
  - Tags and stickers are instanced quads drawn from a small atlas, not DOM over the
    canvas.
  - The hover card is DOM, anchored to the projected cover, and repeats the text for
    assistive technology through the rail and the list.
- **Hit proxies:** invisible, non-merged boxes per prop and per bookcase section, with
  a real raycast. Props stay non-pickable themselves. A click on a proxy sets the
  target and does not deselect.
- **The switch between cards and 3D:**
  - Filters, sort and dim live in the URL on both pages (`useGamesShelf`), with
    `game=<slug>` for the picked game and `at=<target>` for the zoom.
  - The view links carry the whole query.
  - `useRouteFocus` skips its scroll-to-top when the move is between `/shelf/games`
    and `/shelf/3d`, and the toolbar's viewport offset is restored instead.
  - The switch runs inside `document.startViewTransition` when it exists (a 250 ms
    cross-fade), and cuts under reduced motion or without the API. React Router's
    `viewTransition` prop needs a data router, and this app uses declarative mode,
    so the implementer wraps `navigate` in `flushSync` inside the transition.
  - The stage's poster placeholder shows in every mode, not only room mode.

### Decisions and tradeoffs (my calls, auto mode)

1. **The cartridge game.**
   - Rule: the N64 game with the latest `last_played_on` or `playing_since`.
   - Fallback: Body Harvest (by slug `body-harvest`, else by title), then the
     current rule.
   - `finished_at` is not used, because Joey's N64 finish dates are approximate
     childhood dates (1996–1999) and would pick Army Men over Body Harvest. No N64
     game has a play date today, so Body Harvest shows.
2. **Rail and cover wall over crates and shelf pages.** It shows the most whole covers
   a page, reuses the shown-case idiom, and the rail is the keyboard route and the
   text twin in one.
3. **Shelf order in the room is platform first, then the sort.** Otherwise "dynamic
   sections" vanish under a Rating sort. The cards view is unchanged.
4. **A click on the bookcase in the whole-room view zooms to that section** instead
   of opening a spine. Spines are texture at that distance. Desktop e2e tests that
   click a spine change with this.
5. **N64 and CRT are separate targets.** A frame holding both is barely a zoom, and
   the label would not read.
6. **Status marks get shapes for all five statuses**:
   - filled for playing
   - solid for finished
   - outline for backlog
   - half-filled for paused
   - struck for abandoned

   This extends the design system's marks, and `docs/design-system.md` records it in
   task 4.
7. **Poster size is dropped in 3D.** Dim finished maps to dimming finished covers.
8. **The rail is desktop only this round.** Phones keep the #745 flow. Rail chips on
   phones are a follow-up only if Joey asks.
9. **No new dependency.**

### Performance budget

Unchanged: desktop room at most 260 draw calls and 110k triangles. The phone gate is
at least 45 fps on medium. The wall adds at most:
- 33 cover quads
- 33 tag quads and stickers, instanced, so about 3 draw calls
- one cover atlas, 2048 x 1024 at high, 1024 x 512 at low

The cartridge stays under 500 triangles. The hit proxies cost raycasts only.

## Accessibility

- The rail is a `nav` with real buttons and `aria-current` on the active target.
- The rail's text repeats what the scene shows as pictures: now playing, the
  cartridge's game, the tally numbers.
- The wall's covers are reachable from the existing list and through the rail. The
  arrow keys page the wall, Enter opens, and Escape steps back in this order: drawer,
  shown case, zoom.
- Focus never falls to `body`.
- Reduced motion cuts camera moves and the switch's cross-fade.
- Status reads by shape, never by colour alone.

## Sources

- Mockup README and framing table: `mockups/2026-12-05-shelf3d-zoom-cart/README.md`.
- Research on the code, summarised in the session:
  - camera and stages: `RoomCamera.jsx`, `room/stages.js`, `useStage.js`
  - cartridge: `room/buildN64.js:192-250`, `RoomProps.jsx:15-22, 71-93`
  - cards parity: `pages/Games.jsx`, `components/shelf/PosterCard.jsx`, `useGamesShelf.js`
  - scroll reset: `lib/useRouteFocus.js:18-42`
- react-router 8.5.3 (`frontend/node_modules/react-router/package.json`). The Link
  `viewTransition` and `preventScrollReset` props are documented for data routers.
  This app is declarative (`frontend/CLAUDE.md`).

## Open questions

1. Joey's phone fps (the #746 gate) is still unmeasured, and the wall changes the
   scene, so it is measured after task 4.
2. A real cover for Body Harvest exists in the data (IGDB `co5j8e`). If its portrait
   art crops badly on the landscape label, the label uses a blurred fill, like the
   N64 show view.

## Smoke check

No change: `<title>3D shelf · My Shelf</title>`. The cards page title is unchanged.

---

# Plan

Tracking: stories #755-#759 under epic #708, one per task. Model: Sonnet unless a task says
otherwise. Two implementers at a time on disjoint files. Everything stays behind
`shelf3dRoom: 'admin'` except task 2's changes to the cards page and the switch, which
are public and must not change the cards page's look.

### Task 1 (#755): The N64 cartridge

- **Files:** `room/buildN64.js` (the cartridge part only), `RoomProps.jsx`
  (`cartridgeGame`), `content/shelf3d.js` (the fallback slug), `room/props.test.js`,
  `RoomProps.test.jsx`, `room/README.md`.
- **What:**
  - Rebuild the cartridge as one convex arc across the top, a recessed label well, grip
    ridges on the upper sides front and back, and a narrower connector edge at the
    bottom, matching `cart.html`.
  - Label art comes from the chosen game's cover through the existing `setLabel` path,
    with a blurred fill if the crop is poor.
- **Acceptance:**
  - `cartridgeGame` returns the latest-played N64 game, with Body Harvest as the
    fallback (unit tests for all three cases).
  - The cartridge stays under 500 triangles (a test counts them).
  - A 1280 screenshot of the N64 zoom (after task 3) or of the hero view shows the curve
    and the Body Harvest label.

### Task 2 (#756): One shelf, two views (the switch)

- **Files:** `lib/useGamesShelf.js` (URL state), `pages/Games.jsx` (flag-gated 3D chip,
  `game=` highlight), `pages/Shelf3D.jsx` (URL state, poster placeholder in every
  mode), `components/shelf/LayoutToggle.jsx` (carry the query, view transition),
  `lib/useRouteFocus.js` (no scroll reset between the two views; toolbar offset
  restored), a new `lib/viewSwitch.js`, and tests beside each.
- **What:**
  - Filters, sort, dim, `game` and `at` move into the URL and are read on mount.
  - Switching views keeps the toolbar at the same viewport offset.
  - There is a 250 ms cross-fade through `document.startViewTransition`, which cuts
    under reduced motion or without the API.
  - The Random sort keeps its seed across the switch (`seed` in the URL).
- **Acceptance:**
  - An e2e that switches cards to 3D to cards with a status filter, a sort and a
    search asserts that the state survives both ways.
  - The toolbar's `getBoundingClientRect().top` changes by at most 4 px across the
    switch.
  - The 3D chip is hidden when `shelf3d` is not `'on'`.
  - The cards page's visual baselines are unchanged.

### Task 3 (#757): Desktop zoom (rail, targets, hit proxies)

- **Files:** new `room/targets.js`, `room/hitProxies.js`, `RoomRail.jsx`; `useStage.js`
  and `room/stages.js` (target state); `RoomCamera.jsx` (goal from target);
  `RoomScene.jsx` (proxies, `onPointerMissed` rules); `pages/Shelf3D.jsx` (rail
  layout); `lib/shelf3dSelection.js` (the Escape order); `content/shelf3d.js`; tests;
  READMEs.
- **What:**
  - The rail, the targets from the mockup's framing table, proxies with a hover cue
    (corner brackets and a label), and `at=` in the URL.
  - A whole-room click on the bookcase goes to that section, using the section list
    from task 4's `sections.js`. This task lands `sections.js` and its tests first.
- **Acceptance:**
  - Every target is reachable by mouse and keyboard.
  - Escape steps back in order.
  - Reduced motion cuts.
  - Unit tests for the target goal switching and `startMove`.
  - e2e (desktop, `?quality=low`): rail to N64, assert `aria-current` and the rail's
    text "In the console: Body Harvest"; Escape returns.

### Task 4 (#758): The cover wall

- **Files:** new `room/coverWall.js` (ledge layout, paging), `CoverWall.jsx` (case
  moves, atlas, tags, stickers), `room/tagAtlas.js`; `RoomCases.jsx` (per-instance
  ledge transforms, dim finished); `lib/roomCaseArt.js` (the cover atlas);
  `pages/Shelf3D.jsx` (Dim finished on the toolbar, paging controls in the rail
  header); `docs/design-system.md` (status marks, the 3D parity table); tests.
- **What:**
  - Everything in the mapping table that sits on or around a cover.
  - Paging is 33 a page on the desktop wall.
  - The hover card is DOM, anchored to the projected cover.
- **Acceptance:**
  - At 1280 and 1440 in both themes, the Switch and N64 walls match `a.html` shots.
  - A unit test checks every field in the mapping table is present for a fixture game
    with all features set.
  - The wall stays within budget (draw calls logged by `?hud=1`).
- **Model:** Sonnet. Escalate after three fix rounds as usual.

### Task 5 (#759): Tally board and the strip

- **Files:** new `room/buildTallyBoard.js` (canvas texture, a zoom target),
  `RoomStrip.jsx` (the links line and freshness, reusing the cards page components);
  `RoomProps.jsx`; `pages/Shelf3D.jsx` (strip and the empty state on the stage); the
  figures function shared with `Games.jsx` (moved to `lib/` if it is inline); tests.
- **Acceptance:**
  - The board's numbers equal the cards page's figures for the same data (a unit test
    on the shared function).
  - The strip's links match the cards page.
  - The empty state shows with a search that matches nothing.

### Then: #746 launch

Unchanged, plus a parity walk-through against the mapping table and Joey's phone fps
after task 4.

### Order

```mermaid
flowchart LR
  T1[1 cartridge] --> T3
  T2[2 the switch] --> T5
  T3[3 zoom + sections] --> T4[4 cover wall]
  T4 --> T5[5 tally + strip]
  T5 --> L[#746 launch]
```

Tasks 1 and 2 run as a pair, on disjoint files. Then 3, 4 and 5 run in sequence, each
one PR.

### Ship notes

- No migration and no backend change.
- Task 2 changes public pages (the cards page's URL and the switch) and ships to
  everyone. The rest stays behind `shelf3dRoom: 'admin'`.
- Rollback: revert the PR. For task 2, the cards page keeps working with no query
  params.
- The changelog gets one bullet for task 2 (the smoother switch), and the 3D room's
  bullet comes with #746.
