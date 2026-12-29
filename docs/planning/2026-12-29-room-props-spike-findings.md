---
type: spike-findings
status: done
issue: 1295
epic: 820
kind: spike
mode: auto
---

# Spike findings: queue and comics props in the 3D bedroom (#1295)

Card: [2026-12-29-room-props-spike-card.md](2026-12-29-room-props-spike-card.md). Line
numbers are from `main` at `83aae845`. Paths are under `frontend/src/` unless they say
otherwise. Calls marked "for Joey to confirm" are taste choices made in auto mode.

## Answer

Both stacks are cheap enough to build on the exact figures. Together they add 8 draw calls,
1,036 triangles and under 1 kB gzip in the prototype. The work is in the text twin and the pinned tests, not the scene. Build
both, with the comic stack replacing #858. A phone frame rate was not measured; that check
belongs to the build.

## Measurements

The prototype was two code-built floor stacks behind `?props=queue,comics`, with a camera
view, hit box and rail entry each. It is not committed.

### Exact figures

Chromium on the Mac's GPU (Apple M5 Pro), 109 games, `?light=theme`, dark, whole room.

| View | Props | Draw calls | Triangles | Textures | Geometries |
|---|---|---|---|---|---|
| Desktop 1280x800, high and medium | none | 154 | 128,521 | 34 | 80 |
| | queue | 159 (+5) | 129,243 (+722) | 35 | 83 |
| | comics | 157 (+3) | 128,835 (+314) | 35 | 82 |
| | both | 162 (+8) | 129,557 (+1,036) | 36 | 85 |
| iPhone 14 viewport, medium | none | 148 | 127,519 | 32 | 77 |
| | queue | 153 (+5) | 128,241 (+722) | 33 | 80 |
| | comics | 151 (+3) | 127,833 (+314) | 33 | 79 |
| | both | 156 (+8) | 128,555 (+1,036) | 34 | 82 |

The "none" rows match the #853 baseline (154 and 128,521).

The stacks are also paid for where they cannot be seen, because the shadow pass still draws
them:

| View | without | with both |
|---|---|---|
| Phone shelf view ("Browse the shelf"), medium | 118 calls, 120,889 triangles | 125, 121,889 |
| Desktop whole bookcase (`?at=all`), high | 137 calls, 123,745 triangles | 145, 124,781 |

The phone shelf view's budget is 130 calls, so 125 leaves 5. Its triangle budget (45k) is
already exceeded without the props. In neither view do the stacks cover a case.

`Shelf3D` chunk, `origin/main` against the prototype build:

| | main | with both stacks | change |
|---|---|---|---|
| raw | 1,123,022 B | 1,124,979 B | +1,957 B |
| gzip -9 | 318,208 B | 318,991 B | +783 B |

The entry chunk's name did not change (`index-Bco10w8o.js`). The prototype had no data
read, facts rows or stage link, so a built version will be larger than this.

### Frame time

Median time for one frame, each frame finished with a one-pixel read, so it is not capped by
the display. Five loads of 120 frames per cell on the Mac's GPU, order rotated, dpr capped by
the tier. Load averages ran from 3.5 to 6.8. Ranges are the lowest and highest load's median.

| View, tier (ms per frame) | none | queue | comics | both |
|---|---|---|---|---|
| Desktop, high | 2.2 (1.9-3.2) | 3.0 (2.2-3.2) | 2.9 (2.3-3.1) | 2.8 (2.0-3.0) |
| Desktop, medium | 2.3 (1.5-2.4) | 2.4 (1.7-2.4) | 2.4 (2.0-2.4) | 2.0 (1.6-2.3) |
| Phone viewport, medium | 1.9 (1.5-2.8) | 1.9 (1.6-3.4) | 1.9 (1.7-3.7) | 1.9 (1.7-2.4) |
| Phone viewport, low | 2.4 (2.1-2.4) | 2.4 (2.4-2.5) | 2.4 (2.3-2.5) | 2.1 (1.5-2.4) |

The differences are inside the spread between loads; some cells are faster with more props.

Software GL (SwiftShader), phone viewport, medium, three loads of 8 frames each, load 4.3 to
10.0: none 89.5 ms, queue 90.4, comics 90.5, both 91.3. That is 2% for both, inside the
spread of the "none" loads (87.3 to 93.0).

These figures cannot say what a phone does. The GPU is a desktop part, the phone rows are
only a viewport and pixel ratio, and software GL is a CPU rasteriser that the site never
draws the room with (it shows the poster, `pages/Shelf3D.jsx:75-79`). A forced read each
frame also stalls the GPU in a way the page does not. The tables show no difference large
enough for this method to see. They are not proof of a phone frame rate.

### Budget

| Per prop | Both together |
|---|---|
| 5 rendered calls at most (shadow pass counted), 800 triangles, one canvas texture of 256x160 or less | 8 calls, 1,500 triangles, 3 kB gzip including the wiring; no added calls in the bookcase views |

- The room's budget (`docs/planning/2026-12-05-shelf3d-cozy-room-design.md:157-167`) is
  240 calls on a phone at medium and 260 on desktop. There is room: 156 with both.
- The triangle budget of 110k is already exceeded without the props (128k). The stacks add
  0.8%. The overrun is not this spike's to fix.
- Hide both stacks while the camera looks at the bookcase front, as the want box does
  (`components/shelf3d/room/targets.js`, `wantBoxHidden`). That was not prototyped; the
  build measures it.
- The queue stack can go from 5 calls to 3 by using one roughness for the boxes and their
  labels (`createKit` splits a draw per roughness, `components/shelf3d/room/buildProps.js:88-106`).
- jsdom builder tests count meshes, and a mesh that casts a shadow is drawn twice. State the
  limit in rendered calls: meshes plus shadow casters.
- Gate for the build: at least 45 fps on medium on Joey's phone, the cozy-room gate. `?hud=1`
  alone cannot show it, because the idle room draws on demand and the HUD reads "idle". The
  check needs a continuous-render switch, as #853 used
  (`docs/planning/2026-12-17-shelf3d-time-of-day-spike-findings.md`).

## Placement and looks

| Prop | Where | For Joey to confirm |
|---|---|---|
| This week: three tape cases with a card on top | On the rug in front of the TV stand, left of the N64 | yes |
| Comics: thirteen thin books | On the floor to the left of the queue stack | yes |

The comic stack was first placed by the bookcase. The want box hid most of it in the room
view and on a phone, and the tally board and beanbag take the rest of that side. In its
second place it shows in both, but it covers part of the rug build's booklet and the base
of the queue stack. **No clear spot for the comic stack is proven.** Its story has to find
one, checked by projection as `targets.test.js` does for the want box. The side table and the
TV stand's shelf are the fallbacks to try.

Names on the cards cannot be read from the whole-room view. The hover label, rail and facts
rows name the props, as they do for the other props.

## Data

| Prop | Source | Why | Public only because |
|---|---|---|---|
| This week | `GET /api/public/queue`, live, no snapshot | The `next` body has no queue: its fields are tonight, wanted, buy_now, preorders, later, not_on_cartridge and comics_this_week (`backend/public/outputs.py:226-239`) | The response model carries five fields, and a slot shows only when its title is public and unlinked or linked to a public item (`backend/public/queue.py:47-86`) |
| Comics | the `items` snapshot the room already reads, filtered to `type === 'comic'` | No new request. `useGamesShelf` drops comics (`lib/useGamesShelf.js:65-68`), so the story exposes them | `/api/public/items` filters on `is_public` (`backend/public/collection.py:41`), the rule `/api/public/comics` uses (`backend/public/comics.py:716`) |

- `next.comics_this_week` was tried for the comic stack and rejected: it lists only this
  week's issues and was empty on 2026-12-29.
- `/snapshot/comics.json` (11.9 kB) would add run state and read progress. The prop needs a
  count, and `items` has it: 13 comic items and 13 series on 2026-12-29.
- Count series with `!item.wanted`, as `/shelf/comics` does for its figure
  (`backend/comics/domain.py:919-925`). None of the 13 was wanted on 2026-12-29. With none on
  the shelf the stack stays as scenery, the rail has no note and the facts row is the link.
  The 13 items are series, so the number of books in the stack means nothing.
- No new snapshot is proposed. The live read returns what `/shelf/queue` already shows
  anyone, so it adds no exposure. #1295 said a queue snapshot waits on #1277; that fix merged
  on 2026-12-29 (#1313), after these measurements.
- A cold API gives no queue for up to a minute. The stack, its rail entry and its link are
  there without data; only the titles arrive late.
- **Comic covers cannot be drawn in the room.** `comicvine.gamespot.com` sends no
  `access-control-allow-origin` header, and a canvas needs it
  (`components/shelf3d/coverLoader.js:1-19`). All 13 covers are on that host. The comic
  stack is plain colour. This also answers that check on #721.
- Queue posters are on `image.tmdb.org`, which allows it, but showing them needs the TMDB
  and JustWatch credits (`pages/WatchedQueue.jsx`). Titles only (for Joey to confirm).

## How each prop is reached

A stack follows the tally board: the camera goes to it, and a button on the stage opens its
page. A click on the stack does not navigate by itself (for Joey to confirm).

| | This week | Comics |
|---|---|---|
| Opens | `/shelf/queue` | `/shelf/comics` |
| Desktop pointer | hit box, hover name "This week", click zooms | hit box, hover name "Comics", click zooms |
| Camera target | `?at=queue` | `?at=comics` |
| Stage button when zoomed | "Open This week" | "Open the comics shelf" |
| Rail note | see the queue states below | "13 series" |
| "In the room" row | "This week": the same words, linked | "Comics": "13 series", linked |
| Poster | in the baked image; the facts row is the way in | the same |

The queue answers with `up_next`, `watched` and `paused` entries
(`backend/public/queue.py:41-45`), so the rail note has four cases (words for Joey to
confirm):

| Read | Note |
|---|---|
| Something is up next | its title, and "+1" or "+2" |
| Entries, none up next | "Nothing left this week" |
| No entries | "Nothing queued" |
| Not landed or failed | none |

The stack stands one case per entry and never fewer than one, so its card and hit box have
something under them.

**Focus order.** Append the two rail entries after Want list, so no existing tab stop
moves: All games, the sections, Whole room, TV, Console, Tally board, Want list, This week,
Comics (for Joey to confirm). The rail is the keyboard route
(`components/shelf3d/RoomRail.jsx:41-53`); the canvas takes no focus. The stage button
comes after the rail in the page, as the board's does
(`components/shelf3d/ShelfStageActions.jsx:54-64`). Tabbing through the prototype gave that order: the rail
entries, then Back to the room and Lamp. From the "This week" rail entry the stage link is
four Tab presses away (Comics, Back to the room, Lamp, the link); the link itself was not
prototyped.

**`RoomFacts`.** Two rows, shown whenever there is no rail (a coarse pointer, under 1024 px,
or beside the poster; `pages/Shelf3D.jsx:347-358`). The links use the row's existing 44 px
phone target (`components/shelf3d/RoomFacts.jsx:10`). The queue row keeps its link when the
read is empty or has not landed, unlike the rows that hide without a value
(`RoomFacts.jsx:21-23`), because it is the only way to the page on a phone.

**Phone and touch.** The "In the room" rows are the route, under 1024 px and on any coarse
pointer, a wide tablet included. The canvas gets no new tap targets: there are no hit boxes
or zoom there (`pages/Shelf3D.jsx:122`), and two small floor props would compete with the
bookcase tap and the "Want list" button (for Joey to confirm).

**Poster.** `public/shelf3d/room-{dark,light}.webp` and `posterAltDark`/`posterAltLight`
(`content/shelf3d.js`) are re-baked by each story that adds a stack
(`components/shelf3d/README.md`, The poster).

## #858 and #721

The comic stack replaces #858. #858 asks for "a trade stack or rack" with a text-twin path
and a chunk-size check, which is this prop. Two details change: the data is the `items`
snapshot rather than `/snapshot/comics.json`, and it stands on the floor by the TV rather
than beside the bookcase. Rewrite #858 as story 3 and remove `deferred`; do not file a
second issue. #721 (comics as cases on the bookcase) is unaffected.

## What a build touches

| File | Change |
|---|---|
| `components/shelf3d/room/` new builder | the two stacks, with a test on draw calls and triangles |
| `components/shelf3d/RoomProps.jsx` | mount and dispose |
| `components/shelf3d/room/targets.js`, `hitProxies.js` | `PROP_IDS`, `PROP_VIEWS`, `PROP_BOXES` |
| `components/shelf3d/room/targets.test.js:114`, `hitProxies.test.js:18-27` | the pinned lists, changed on purpose |
| `components/shelf3d/RoomRail.jsx`, `ShelfStageActions.jsx`, `RoomFacts.jsx`, `useShelfBody.js` | entries (a `note`, not a `count`, which reads as games), buttons, rows, data |
| `pages/Shelf3D.jsx`, `ShelfStage.jsx`, `RoomScene.jsx`, `lib/useGamesShelf.js` | passing the data through |
| `RoomProps.test.jsx:183-191`, `pages/Shelf3DWant.test.jsx:143-146` | the pinned builder list, and "want is the last rail entry" |
| `pages/Shelf3D*.test.jsx`, e2e mocks | stub the queue read |
| `frontend/scripts/check-entry-chunk.mjs` | a gzip ceiling for the `Shelf3D` chunk, #858's chunk-size check |
| `content/shelf3d.js` | words |
| `components/shelf3d/README.md`, `room/README.md`, `docs/design-system.md:798` | the twin now covers five things |
| `frontend/changelog.md` | one entry per shipped story |

No backend change, migration, route or `render.yaml` change.

## Proposed stories

In dependency order, under #820. None is filed. Each story ships its own poster, so no
deploy lists a prop the still image lacks.

### 1. 3D bedroom: "This week" stack by the TV

**Problem.** The room shows games only and has no way to the week's queue.

**Acceptance criteria.**
- [ ] A code-built stack in front of the TV stand, at most 5 rendered calls (shadow pass
      counted) and 800 triangles.
- [ ] It is hidden from the moment the camera heads for the bookcase (section views and the
      phone shelf view), which draw as many calls as before.
- [ ] Camera target `at=queue`, hit box, hover name, rail entry after Want list, and an
      "Open This week" stage button to `/shelf/queue`.
- [ ] An "In the room" row links to `/shelf/queue` under 1024 px, on touch and beside the
      poster, with or without data.
- [ ] The room reads `/api/public/queue` and uses only titles and states. The rail note and
      row follow the four cases above; the stack stands one to three cases.
- [ ] No poster art and no snapshot.
- [ ] The keyboard route is covered in e2e and axe passes; pinned lists are updated.
- [ ] Both posters are re-baked and their alt text names the stack.
- [ ] `check-entry-chunk.mjs` fails the build when the `Shelf3D` chunk passes a gzip ceiling,
      set at 3 kB over its size before this story.

**Out of scope.** A queue snapshot, queue posters and their credits.

### 2. 3D bedroom: comic stack (rewrite of #858)

**Problem.** Comics have no place in the room.

**Acceptance criteria.**
- [ ] A plain-colour stack, at most 3 rendered calls and 800 triangles, hidden where the
      queue stack is.
- [ ] Its spot overlaps neither the queue stack, the rug build nor the want box, and is in
      frame at 16:9 and in the phone's portrait view, shown by a test.
- [ ] Target `at=comics`, hit box, rail entry, stage button and facts row to `/shelf/comics`.
- [ ] The count is public comic series that are not wanted, from the `items` read; no new
      request.
- [ ] Both posters are re-baked and their alt text names the stack.
- [ ] The `Shelf3D` chunk stays under story 1's ceiling.

**Out of scope.** Comic covers in the room, comics on the bookcase (#721).

### 3. 3D bedroom: check the stacks on a phone

**Problem.** No phone has drawn the stacks, and the idle HUD cannot report a frame rate.

**Acceptance criteria.**
- [ ] A query switch renders continuously for a measurement (off by default).
- [ ] Joey's phone holds at least 45 fps on medium, room and shelf views (`needs-joey`).

**Out of scope.** Fixing the triangle budget overrun.

## Screenshots

Kept outside the repo, in the session scratchpad under `1295/shots/`: each stack up close,
the room with and without on desktop, the phone viewport in both themes, and the bookcase and
shelf views. The prototype is saved there as `1295/prototype.patch`, with the measuring
scripts and their raw results.

## Second opinion

Gate: spike findings. Model: `gemini-4-carbon-medium`. Conversation:
`372ec546-5260-46ca-be45-70747ed9ef8a`. Verdict: fix first. No denied actions reported. It
could not read the prototype, the raw results or the screenshots. The text above is the
revised version.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | The live queue read and the poster bake widen the #1277 leak | Critical | Rejected: the queue shows a slot only for a title that is already public, and `/shelf/queue` serves the same body to anyone; #1277 changes a want-list movie item's visibility, which the bookcase (owned games) does not draw. A sentence on this was added. #1277 closed the same day (#1313) |
| 2 | The `?hud=1` phone gate reads "idle"; the stacks still draw during the move to the shelf; the one-pixel-read timing is no proof | Critical | Accepted: the gate needs a continuous-render switch, the stacks hide on the camera's goal, and the timing is stated as no proof |
| 3 | The comic count would include wanted series; series are not books; the zero case was undefined | Important | Accepted: `!wanted`, and the zero case is written |
| 4 | No clear floor spot for the comic stack is proven | Important | Accepted: said plainly, with a test as a criterion |
| 5 | `watched` and `paused` entries break the rail words; an empty queue leaves a floating card | Important | Accepted: four cases, at least one tape case |
| 6 | A mesh count in jsdom is half the rendered calls | Important | Accepted: limits are in rendered calls |
| 7 | Files and pinned tests missing; no automated chunk-size check | Important | Accepted: both added |
| 8 | Four stories are too many, ship a stale poster and read the queue on every visit | Important | Accepted in part: three stories, each re-baking the poster. The read stays on poster visits too, because the facts row beside the poster shows it, and `/shelf*` pages already call the API |
| 9 | Tab distance to the stage link, coarse pointers above 1024 px, `count` on rail entries, three stale line numbers | Minor | Accepted: all fixed or stated |
