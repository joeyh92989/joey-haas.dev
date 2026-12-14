---
type: plan
status: done
kind: UI / UX (public page, small)
mode: auto
---

# IndieWeb: Colophon steps link out (#867, epic #824)

Design: [`2026-12-10-indieweb-craft-design.md`](2026-12-10-indieweb-craft-design.md) D7
(trimmed 2026-12-11: no TIL links).

## Problem

The Colophon's architecture figure (`components/ArchitectureFigure.jsx`, words in
`content/architecture.js`) is a dead end: its numbered caption says what each part does
and points nowhere.

## Scope

In: "See" links on caption steps, a hover/focus highlight of the matching edge in the SVG,
reduced-motion behaviour, tests, changelog.

Out: links inside the SVG (it stays `role="img"`, whose children assistive tech does not
reach), TIL links, any change to the diagram's geometry or words.

## Decisions

- **Which steps link (my call, from the current step text and `/shelf/how`'s stops):**
  - Step 1 (the nightly job) → `/shelf/how#stop-7` "Rebuilds itself every night".
  - Step 5 (the build writes the API's public output into the snapshot) →
    `/shelf/how#stop-8` "Keeps the private parts private" (only public output reaches the
    snapshot).
  - Step 4 (shelf and stats pages) → `/stats`.
  - Steps 2 and 3 get no link (nothing on the site says more).
  The design said "the snapshot step to #stop-8": step 5 is that step. If reading stop 7/8
  shows a better match, say so in the report rather than guessing silently.
- **Data, not markup:** steps in `content/architecture.js` become `{ text, see?: { to,
  label } }` (or a parallel `links` array if changing the shape ripples too far; say
  which). Link text names the destination, e.g. "See: Rebuilds itself every night" and
  "See: the site's figures", never a bare "See" (link purpose out of context).
  Internal links use react-router `Link`; `/shelf/how#stop-7` must scroll to the stop
  (check how `StopIndex.jsx` links work and whether HowItWorks handles a hash on
  arrival from another page; if it does not, add the smallest fix there and test it).
- **Highlight (my call):** steps map 1:1 to `EDGES` by index (the file comment says the
  edges are drawn in step order). Hovering or focusing within a caption `li` sets an
  `activeStep` state; the matching edge and its badge get an emphasis class (stroke
  colour/width from existing tokens, e.g. the accent). No motion: the change is instant,
  so reduced motion needs nothing extra, but any transition added must sit under
  `motion-safe:`. The `li` is not made focusable itself; focus within comes from its
  link (steps without a link highlight on hover only, which is decoration, fine per D7).
- Class constants go in the existing `archClasses.js` (a public module).

## Tasks

1. Content shape + links, tests in `ArchitectureFigure.test.jsx` (links' names and hrefs,
   steps 2 and 3 have none, the list is still an `ol` with five items, SVG still
   `role="img"` with its label).
2. Highlight on hover/focus with tests (focus a link → the matching edge has the
   emphasis class; blur → none).
3. Hash scroll on arrival at `/shelf/how#stop-N` if missing.
4. Changelog bullet under `## 2026-12-11` (add to that heading if present).
5. `npm run lint`, vitest, `VITE_DAILY_SALT=local npm run build`. The Colophon visual
   baseline will change (link text): regenerate with the update-visual-baselines workflow
   after pushing and report what changed.

## Ship notes

No migration, no backend, no smoke change.
