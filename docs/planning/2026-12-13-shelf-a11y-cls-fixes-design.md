---
type: design
status: done
kind: fix
mode: auto
---

# Daily, Taste Match and Recommend a game fixes (#926, #927, #928, #904)

## Problem

Four small public-page bugs from the 2026-12-13 review and the #903 re-review:

- **#926** `/daily` past-days form: the date input (`#daily-past-date`, `DAILY_PAST_INPUT` in
  `components/dailyClasses.js`) and the Go `<Button>` (`pages/Daily.jsx`) are under 44 px on a
  phone, and the input has no `:focus-visible` ring (the global input rule is scoped to
  `.admin-main`).
- **#927** `/shelf/taste`: the snapshot-missing message uses `role="status"`; a load failure is an
  alert (`docs/design-system.md`).
- **#928** `/shelf/taste`: mobile CLS 0.164 on load. While the snapshot loads only one line is
  drawn, then the picker and result layout replace it and push the footer down.
- **#904** "Recommend a game" (`components/RecommendGame.jsx`): the `role="status"` line is
  `empty:hidden`, so it is out of the accessibility tree while empty and some screen readers do
  not announce it when it appears already filled (the waking line).

## Scope

In: the four fixes and their unit/e2e checks. Out: other Daily or Taste Match layout; LoadState
refactors; the year card; anything under `backend/`.

## Solution

1. **#926** Add `max-[700px]:min-h-11` and the site's focus ring
   (`focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2
   focus-visible:outline-ring`, matching `FIELD_LOOK` / `buttonVariants`; copy the exact tokens
   those use) to `DAILY_PAST_INPUT`; `className="max-[700px]:min-h-11"` on the Go button.
2. **#927** `role="alert"` on the missing paragraph.
3. **#928** Real cause (measured with `layout-shift` entry sources): the one shift is
   `RootLayout`'s one-line Suspense fallback ("Loading…") while the lazy `TasteMatch` chunk
   loads, replaced by the whole page (the footer jumped from y=647 to y=1191 at 390 px). The
   page's own loading state is rarely painted. Two reserves, both plain `min-h` steps:
   - `App.jsx`: the `shelf/taste` route element gets its own `<Suspense>` with a one-line
     fallback whose `min-h` steps (7 widths, breakpoints 340, 370, 540, 700, 860, 1070) stand in
     for the header plus layout, tuned so the footer lands within a few px of the loaded page.
   - `TasteMatch.jsx`: while `items === undefined` the loading line sits in a container whose
     `min-h` (652 / 608 / 412 px at <700, <860, wider) matches the loaded layout.
4. **#904** Replace `empty:hidden` with `empty:mt-0` so the empty line stays rendered (zero
   height: an empty `<p>` has no line box) and in the accessibility tree; no visual change.

## Decisions and tradeoffs

- My call: no mockup. Every change applies an existing design-system rule (44 px phone targets,
  the focus ring, alert for failures) or reserves space for content that already exists.
- My call (#928): the route chunk is not imported eagerly (it would put the page in the entry
  chunk, against `check-entry-chunk`); a route-level fallback reserves the height instead. The
  heights are px steps because the header wraps with width; layout height changes at 700 px
  (Tailwind's `max-[700px]` is strictly below 700), not 600 px as first assumed.
- My call (#928): reserve height rather than draw skeleton shells. Same CLS result, less code, and
  no fake controls a screen reader could land on.
- My call (#904): `empty:mt-0` keeps layout identical, so no visual baseline regeneration should be
  needed; if a baseline moves anyway, that is a finding, not something to regenerate blindly.

## Sources

- Issues #926, #927, #928, #904 (evidence lines cited there)
- `frontend/CLAUDE.md` (tap targets, focus ring, design tokens); `docs/design-system.md`
- `docs/learnings.md` 2026-12-11: a new control on a public page runs
  `verify.spec.js -g "tap targets"`

## Open questions

None.

## Smoke check

No smoke check pins these strings or routes. No changelog entry (fixes).

## Plan

### Task 1: the four fixes

Files: `frontend/src/components/dailyClasses.js`, `frontend/src/pages/Daily.jsx`,
`frontend/src/pages/TasteMatch.jsx`, `frontend/src/components/RecommendGame.jsx`, their existing
unit tests, and e2e specs only if a check below needs one.

Acceptance criteria:
- #926: at 390 px the date input and Go button are each >= 44 px tall; keyboard focus on the input
  shows the 2 px ring (computed `outline-style: solid`, `outline-width: 2px`).
  `npx playwright test e2e/verify.spec.js -g "tap targets"` passes.
- #927: a unit test with the snapshot resolving to `null` finds the message by `role="alert"`;
  seen failing first.
- #928: measured layout-shift score on `/shelf/taste` at 390x844 against `npm run preview` of a
  production build is < 0.10 (PerformanceObserver `layout-shift`, summed without recent input);
  report before and after numbers.
- #904: the status line exists in the DOM with `role="status"` before any text; a unit test that
  asserts it is not `hidden`/does not carry `empty:hidden`; computed height is 0 while empty.
- `npm test` for touched suites, `npm run lint`, `npm run format:check`,
  `VITE_DAILY_SALT=local npm run build` pass.

## Ship notes

No migration. Frontend only.
