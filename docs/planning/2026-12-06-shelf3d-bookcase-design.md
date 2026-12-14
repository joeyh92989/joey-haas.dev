---
type: design
status: done
kind: UI/UX
mode: auto (Joey, 2026-12-06: "implement this in full auto mode while im asleep")
---

# 3D shelf: the real bookcase, the slide and the turn

Story #765, epic #708. Supersedes `2026-12-05-shelf3d-zoom-covers-design.md`'s cover wall (#758).

## Problem

The cover wall (#758) copied the cards page into the room: ledges, tags, stickers and hover cards. Joey, 2026-12-06: "I think you took it too literally looking at the page. We lost the shelf slide out. Also the red boxes and zoom in on the legos / switch seems unnecessary."

While the wall is up it turns off the bookcase's own hover slide and click flight (`RoomScene.jsx:169`, `matched={wallOn ? NOTHING : matched}`). The slide and the flight are still in the code (`room/caseShells.js:26-38` `hoverTarget`, `RoomCases.jsx:471` `MovingCase`, `FocusPull`), so this is mostly removal and retuning, not a rebuild.

## Scope

**In**
1. Remove the cover wall and everything that serves only it.
2. Sections are camera views of the real bookcase, square on (13° off straight). A whole section fits the frame.
3. Hover slides a case 4.5 cm out, spine still square to you, with no turn, in 0.2 s. It works in every view, the whole room included (Joey, 2026-12-06).
4. A click brings the case all the way out of its slot (the first 42% of a 0.7 s flight), then turns its cover to the camera. The shelf blurs behind it, as it does now.
5. The drawer becomes the mini record sheet, a 320 px panel on the stage's right:
   - a strip with No., the status mark and word, and the heart;
   - the title, then "Released … · studio";
   - the rating, large, with the take beside it;
   - at most three facts;
   - Open the game page, Previous, Next and Close.
6. In the whole room, a click on the bookcase goes to that platform's section. The easel and the loose cases on the TV stand still open a game directly. The TV, the console, the tally board and the want box go to their views.
7. The snow scene, the rug build and the Switch dock stop being zoom targets. No brackets and no boxes: the hover cue is the pointer cursor and one small name above the thing.
8. The tally board reads OWNED, FINISHED with "58 of 109 owned" under it, and THIS YEAR. The rail's note uses the same bases.
9. A want box on the floor at the rug's near right corner. Click it, or the rail's "Want list", to open the want list in the panel. The groups are What's next's: Out now, Preorders, Later.
10. Phone:
    - the #745 stages and the pick bar stay;
    - Show opens the sheet as a bottom sheet (a labelled region, at most 64% of the height), with the case resting above it;
    - a 44 px button on the want box opens the want list in the same bottom sheet.
11. Escape steps back one layer: the sheet, then the view, then nothing.

**Out**
- B's and C's directions.
- A "look closer" step inside a section (C's close frame). Later, only if the 13 px Switch spines prove too thin.
- Triangle cuts (the room is ~128k against a 110k budget, as before; the snow scene's studs are the first cut, not here).
- No-longer-owned games in the room (they stay on the cards page).
- Lists, stats and the activity strip in the room (the sheet links to the game page).

## Mockup

`mockups/2026-12-06-shelf3d-bookcase/a.html` (gitignored; it is in the `feat-shelf-cards-parity` worktree). The interaction alone is in `interaction.html`, and the sheet markup is in `src/engine.js` `sheetHtml`/`wantHtml`.

Shots: `shots/a-{room,hover,section,all,want,board}-1280-{dark,light}.png` and `shots/a-phone-{pickbar,sheet,want,want-open}-390-{dark,light}.png`.

Joey picked A (2026-12-06). B and C were rejected:
- **B (stay in the room):** the furniture covers picked cases, the cover is small, and the card has to follow the camera.
- **C (one shelf, close):** too many steps, and arrows as the main control are what sank the earlier shelf pages.

## Decisions

| # | Decision | Who |
|---|---|---|
| E1 | Direction A, "Stand at the shelf". | Joey |
| E2 | Hover slides in every view, the whole room included. In the whole room the hover name reads the section ("Nintendo 64 · 31") and a click goes to the section. | Joey |
| E3 | The five-shape status rule (Playing as a dot) is dropped with the tags. The sheet uses `StatusMark`, the game page's squares. | my call |
| E4 | The phone's bottom sheet is a labelled region, not a dialog: no focus trap, and Close and Escape put the case back (the drawer's existing contract). | my call (the mockup's) |
| E5 | Naming: the rail entry and the panel say "Want list", the object is a box (aria-label "Want list"). | my call |
| E6 | The sheet's number comes from `lib/catalogue.js`, the client-side rule `shelf_number` was tested against, so no extra request per pick. | my call |
| E7 | The sheet's facts, at most three: My copy; Play style when set; then Finished (with "N times"), Playing since, or Last played. Studio is the item's `creator`. | mockup |
| E8 | Previous and Next in the sheet walk the bookcase's visible order (today's `prevId`/`nextId`). | mockup |
| E9 | Dim finished and the toolbar stay. Cases that the filters leave out step back into the shelf. | mockup |
| E10 | One unshadowed key light on the picked case, kept in the scene at zero intensity so switching it on does not recompile materials. | mockup, my call to include |
| E11 | No changelog bullet. The cozy room is still behind `shelf3dRoom: 'admin'` (`lib/flags.js:13`); the public 3D page is unchanged. The bullet comes with the room's launch. | my call |
| E12 | `docs/design-system.md`'s cover wall section is replaced by an "A bookcase you stand at" section. The hover name has no focus twin in the canvas; the rail and the list are the keyboard's names for the same things, and that exception is written down. | my call |

## Smoke check

`scripts/smoke.sh` pins only that `/shelf/3d` renders and its title, and neither changes. No new public API keys. No migration.

## Plan

Every task:
- Sonnet, tests first.
- `npm test` for the touched files, then `npm run lint` and `npm run format:check` (or the repo's equivalents) clean before its commit.
- Worktree `feat-shelf3d-bookcase-zoom`; push with `git push origin HEAD:feat/shelf3d-bookcase-zoom`.
- Implementers never `git checkout` and never run `git worktree` commands.

**T1. Remove the cover wall** (alone; it touches the hub files)
- Delete `CoverWall.jsx`, `CoverWallUi.jsx`, `useCoverWall.js`, `useWallPage.js`, `room/coverWall.js` and `room/tagAtlas.js`, with their tests and `caseWall.test.js`.
- Remove the wall branches from:
  - `room/caseShells.js`: wall cover buffers and matrices (keep `dimFinished`)
  - `room/targets.js`: `isWallTarget` and the wall branch in `cameraGoal`
  - `room/buildPostFx.js`: the wall bloom
  - `RoomCases.jsx`: `WALL_ATLAS`, the wall flight and `useWallPage`
  - `RoomCamera.jsx`: `wallRef`
  - `RoomScene.jsx`: the `matched` gate, `<CoverWall>` and `<WallCard>`
  - `useStage.js`, `usePostFx.js`
  - `pages/Shelf3D.jsx`: `useCoverWall`, `WallHeader`, the rail's wall controls and the keyboard group's Escape
  - `content/shelf3d.js`: wall copy
- Keep Dim finished on the toolbar, now dimming the bookcase.
- Remove e2e `admin-site.spec.js` `describe('cover wall')` (:534-640). Keep the Dim finished check against the bookcase.
- **Do not touch** the comics' `components/CoverWall.jsx` and `lib/coverWall.js`.
- Accept when: no wall code or copy remains (`grep -rn "wall" frontend/src/components/shelf3d frontend/src/pages/Shelf3D.jsx` shows only unrelated words such as the room's walls); in a section, hover slides and click flies a case and opens the drawer; tests, lint and build are green.

**T2. Hover, pick and the room's cues** (`room/caseShells.js`, `RoomCases.jsx`, `room/hitProxies.js`, `HitProxies.jsx`, `room/targets.js` `PROP_IDS`/`PROP_VIEWS`, `RoomRail.jsx`, `content/shelf3d.js`, `RoomBricks.jsx` and `RoomProps.jsx` only where they register targets)
- `hoverTarget`: slide 0.45 units (4.5 cm), no turn, a 0.2 s spring.
- Pick: out of the slot over the first 42% of a 0.7 s flight (smoothstep), then turn and fly. Port from the mockup's `lib/room.js:887-944` (`tune`, `outK`).
- Reduced motion cuts the moves, as now.
- Hover works in the whole room: the bookcase's cases slide under the pointer there too. A click on a bookcase case in the whole room goes to that case's section (`pickTarget`). The easel and the TV stand's loose cases still select directly.
- Remove the brackets (`buildBrackets`) and the hit proxies and targets for `dock`, `hoth` and `rug`; drop their rail entries. The cue is `cursor: pointer` plus one small name label above the hovered thing, placed on frames that draw.
- Accept when: unit tests cover the slide (no turn), the out-then-turn timing, and the whole-room click going to the section; the dock, snow scene and rug are no longer targets; no bracket mesh exists.

**T3. Section camera and the picked pose** (`room/targets.js` `sectionTarget`, `room/caseShells.js` `showDistance`/show pose, `RoomCamera.jsx`, `FocusPull`)
- `sectionTarget` squares up to the bookcase front at 13° off straight, fitting the whole section (A's frame; 6° hits the TV stand and the side table).
- The picked case comes toward the camera at about 60% of the stage's height, sitting in the stage's left two-thirds so the 320 px panel does not cover it. The shelf blurs behind it.
- A pick that starts outside the case's section (list, TV, console) first moves the camera to the section, then the case comes out.
- E10's key light.
- Accept when: tests cover the frame for a section at 16:9 and the pick waiting for the camera; the screenshot matches `shots/a-section-1280-dark.png` and `shots/a-hover-1280-dark.png` closely.

**T4. The mini record sheet** (`InspectDrawer.jsx` reworked or replaced by `RoomSheet.jsx`, `PickBar.jsx`, `RoomStageUi.jsx`, CSS)
- Desktop: a 320 px panel on the stage's right, laid out as E7 and the mockup's `sheetHtml`.
  - Rating: the game page's large score; "Not played yet" or "Not rated yet" when there is none.
  - The take beside it as a blockquote.
  - No cover.
- Phone: Show opens the same sheet as a bottom sheet (labelled region, at most 64% of the height). The camera widens a little so the case rests above it.
- Escape, Close and a click on the room put the case back.
- Status: `StatusMark` with `statusLabel`.
- Accept when: Vitest covers the strip, the facts rules, the take, Previous/Next and Escape; it matches `shots/a-section-1280-*` (picked) and `shots/a-phone-sheet-390-*`; axe is clean.

**T5. Tally board and rail** (`room/buildTallyBoard.js`, `lib/shelfFigures.js` `figuresLine`, `RoomRail.jsx` notes and width)
- The board: OWNED, FINISHED with "58 of 109 owned" under it (from `finishedOwned`/`owned`), THIS YEAR.
- The rail's note uses the same bases.
- The rail is 168 px wide, with entries: All games, one per section, then TV, Console, Tally board and Want list.
- Accept when: tests cover the board's lines with both bases and the rail's entries; it matches `shots/a-board-1280-dark.png`.
- Runs beside T4: disjoint files.

**T6. The want box** (new `room/buildWantBox.js`, `RoomProps.jsx`, `room/targets.js` (`want` view), the want list panel component, `Shelf3D.jsx` wiring, phone button in `RoomStageUi.jsx`)
- A crate on the floor at the rug's near right corner, turned to the camera.
- Three bays of cases behind tab cards, merged by material: wood, instanced cases and one small atlas. Port from the mockup's `src/props.js`.
- Click it, or the rail's Want list, to move to the `want` view and open the want list in the panel, grouped Out now / Preorders / Later as `WantList`/`lib/wantGroups.js` already does (reuse them; data from `/api/public/next`, snapshot first).
- Phone: a 44 px button over the box opens the list in the bottom sheet, with no camera move.
- `?at=want` works.
- Accept when: tests cover the build (triangle and draw-call counts), the view, the panel's groups and the phone button; it matches `shots/a-want-1280-*` and `shots/a-phone-want-open-390-*`.

**T7. Docs, e2e and learnings**
- `docs/design-system.md`: replace "The cover wall (#758)" (E3, E4, E5, E12, the tally change).
- `components/shelf3d/README.md` and `room/README.md`.
- e2e `admin-site.spec.js`:
  - a desktop click on a spine in a section opens the sheet;
  - Previous/Next;
  - Escape layers;
  - the whole-room bookcase click goes to the section;
  - the want box opens the list;
  - the tally board note;
  - the phone sheet.
  - Name a new 3D spec's shard (`.github/workflows/README.md`).
- `docs/learnings.md`: the session's lessons (CI does not run after the baseline bot's commit; smoke `PRIVATE_KEYS` naming; a new public route needs analytics counting and a reserved slug; the security-review skill reads the cwd; 3D e2e needs its own shard).
- Mark `2026-12-05-shelf3d-zoom-covers-design.md` superseded.
- Screenshots of the built room at 1280 and 390 in both themes against the shots.

**Order**
1. T1 alone.
2. T2 and T5 together (disjoint).
3. T3 and T4 together. T3 owns `caseShells`/`targets`/`RoomCamera` and T4 owns the sheet files; `Shelf3D.jsx` belongs to T4.
4. T6.
5. T7.
6. Finish review: Opus whole-branch review, `/code-review high`, screenshots.

**Ship notes**
- No migration.
- No new public fields.
- Smoke titles are unchanged.
- The visual baselines may need regenerating (no 3D baselines exist).
- The room is behind the `shelf3dRoom: 'admin'` flag, so the public `/shelf/3d` is unchanged.

## Review (2026-12-07)

Two finish reviews ran: an Opus whole-branch review and `/code-review high`. Neither found anything critical. Six important findings were fixed in c377c21e..e8faae95:
- the tally board was not passed `finishedOwned`;
- the phone Want list button was translated twice;
- the phone Show held the case through the sheet widening (the hold now waits only for a move to a new target);
- Previous and Next walked the page sort instead of the bookcase;
- the panel position was guessed from the aspect (now the `lg` media query);
- the phone sheet hid the case on an unscrolled page (now `scrollIntoView`).

Eight minor findings were fixed too: the KeyLight under StrictMode, one Escape per layer, the label hidden on click, the want provider no longer remounting, the counts' single source, a duplicated id, docs and copy, and an e2e test that clicks the box.

Follow-ups filed under #708: #774 (targets unreachable at 768–1023 px with a fine pointer) and #775 (re-bake the room poster with the want box).

Screenshots of the built room are in `mockups/2026-12-06-shelf3d-bookcase-built/` (gitignored), using fixture data.
