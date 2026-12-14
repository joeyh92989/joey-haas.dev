---
type: design
status: done
kind: feature
mode: auto
---

# Hover, select, camera and reduced motion (#715)

Epic: #708. Brief: [`2026-12-03-shelf-3d-cartooney-design.md`](2026-12-03-shelf-3d-cartooney-design.md)
("Interactive Mechanics", "Accessibility & Performance").

## Problem

The bookcase needs interaction: hover pulls a case forward, a click selects it, the camera
orbits within limits and jumps to presets, and reduced motion snaps instead of animating.
Selection is the state the drawer (#716), covers (#717) and search (#718) build on.

## Scope

- **In:** selection state, pull-out targets and springs, outline colour by state, the
  constrained `OrbitControls`, camera presets, reduced motion, touch, a frame-rate check.
- **Out:** the DOM drawer and list (#716), covers (#717), search UI (#718).

## Solution

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> hovered: pointer over case
    hovered --> idle: pointer out
    hovered --> selected: click / tap
    idle --> selected: tap (touch has no hover)
    selected --> selected: click another case
    selected --> idle: click empty space, Escape
```

- `lib/shelf3dSelection.js` (pure): a reducer over `{ hoveredId, selectedId }` with
  `hover`, `unhover`, `select`, `deselect`, `escape`; and `caseTarget(state, id)` →
  `{ z, rotY, outline: 'ink' | 'accent' | 'highlight' }`: hover z +0.35 and accent;
  selected z +0.9, `rotY` 35° (0.61 rad) toward the camera, highlight; else 0, 0, ink.
- `lib/spring.js` (pure): a critically damped step `step(current, velocity, target, dt,
  { stiffness, damping })`, plus `snap` when reduced motion.
- `lib/usePrefersReducedMotion.js`: on `useMediaQuery('(prefers-reduced-motion: reduce)')`.
- Selection lives in a small context, `components/shelf3d/SelectionContext.jsx`
  (`useShelfSelection()`), provided by the page, so #716's drawer and list in the DOM
  read and set the same selection as the scene.
- Each case runs its spring in `useFrame` toward `caseTarget`; with reduced motion it
  sets the target directly. Pointer events: `onPointerOver/Out` (stop propagation),
  `onClick`; `onPointerMissed` on the Canvas deselects; Escape on the window deselects.
- `OrbitControls` (drei): `minAzimuthAngle -0.6`, `maxAzimuthAngle 0.6`,
  `minPolarAngle 1.1`, `maxPolarAngle 1.9` (radians, front hemisphere), `minDistance 3`,
  `maxDistance` from `layoutShelf`'s `cameras.all` distance × 1.2, `enablePan` true with
  the target clamped to `bounds`. Damping on, off under reduced motion.
- Presets: All, Playing, Favorites as buttons above the canvas (DOM, keyboard-reachable)
  calling a camera tween to `layoutShelf(...).cameras[name]`; snap under reduced motion.
  A preset with no matches is disabled with its reason as visible text.
- Touch: drei controls handle one-finger orbit and pinch; a tap selects. R3F v9 fires `onClick`
  whenever the release lands on the object hit at pointerdown, however far the pointer
  travelled, so `onClick` ignores events with `e.delta > 4` (px between down and up);
  a drag that starts and ends on a case does not select it.

## Decisions and tradeoffs

- **Selection in a context, not in the scene** (my call): #716's DOM list and drawer and
  #718's search must read and set it.
- **Our own spring, not `@react-spring/three`**: one small function, no new dependency.
- **Presets as DOM buttons** (my call): keyboard and screen-reader reachable, unlike
  canvas controls.
- **Frame-rate acceptance:** measured with the full games list in Chromium's mobile
  emulation with 4× CPU throttling, recorded in the PR; a real-phone figure if Joey
  supplies one. The PR says exactly what was measured.

## Sources

- drei `OrbitControls` props (three `OrbitControls`: `minAzimuthAngle`, `maxPolarAngle`,
  `minDistance`, `enableDamping`).
- R3F events: `onPointerMissed`, `onClick`, `stopPropagation`.
- `frontend/src/lib/useMediaQuery.js`; `lib/shelf3dLayout.js` (#713) cameras.

## Open questions

None.

## Smoke check

None (flagged route).

## Plan

### Phase A (starts now; new files only)

#### Task 1: selection reducer and targets (TDD)

- `lib/shelf3dSelection.js` + tests: every transition in the diagram; selecting another
  case moves selection; Escape and empty-space deselect; `caseTarget` values per state;
  hovered-and-selected shows selected.

#### Task 2: spring and reduced motion (TDD)

- `lib/spring.js` + tests: converges to the target without overshoot past 1 % at the
  default constants; frame-rate independent (same position after 1 s at 30 vs 120 fps
  within tolerance); `snap` returns the target. `lib/usePrefersReducedMotion.js` + test.

#### Task 3: selection context

- `components/shelf3d/SelectionContext.jsx` + test: provider, `useShelfSelection()`,
  throws outside the provider; Escape key deselects.

### Phase B (after #712 and #713 merge; rebase on `main`)

#### Task 4: interaction in the scene

- Wire the cases' pointer events, springs and outline colours; `onPointerMissed`;
  `OrbitControls` limits; presets bar; provider in `Shelf3D.jsx`.
- Browser check at `/shelf/3d?flags=shelf3d`: hover, click, Escape, a preset, reduced
  motion (emulated) snaps, a phone viewport with touch emulation; FPS measured as above.
- **Accept:** each criterion in #715 demonstrated, screenshots or a short GIF path in the PR.

### Checks

From `frontend/`: `npm run lint`, `npm run format:check`, `npm test`,
`VITE_DAILY_SALT=local npm run build`, `node scripts/check-entry-chunk.mjs`.

### Ship notes

No migration, no backend change, no changelog entry (dark).
