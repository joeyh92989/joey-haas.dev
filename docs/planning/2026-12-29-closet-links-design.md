---
type: design
status: done
pr: 1355
issue: 1300
epic: 1289
kind: UI / UX (two links on public pages, static copy only)
mode: auto
---

# Closet sandbox: links from the tour and Projects (#1300)

Story 3 of `docs/planning/2026-12-23-closet-sandbox-design.md`. The page at `/shelf/closet` is live and
nothing on the public site mentions it.

Second opinion: not run (low-risk)

## Design

- **Tour (`/shelf/how`):** a short paragraph about the closet with a link, after stop 9 and above the closing
  links. The tour's only other mention of clothes is stop 1, the photo intake stop, which the issue rules out.
  Copy lives in `spine.how.closet` (`content/spine.js`).
- **Projects:** a line on the My Shelf card saying what the closet is, with a link, under the card's link row.
  Copy lives in a `closet` field on the card (`content/projects.js`); `Projects.jsx` renders it only when set.
- Both links write the path literally, with tests pinning them to `CLOSET_SANDBOX_PATH` in
  `content/closetSandbox.js`, to keep the sandbox copy out of the entry and spine chunks. They are standalone,
  44 px tall on a phone.
- No new component, route, request or dependency.

## Tasks

- [x] Copy from the `writer` agent, checked against the page.
- [x] Failing tests in `projects.test.js`, `HowItWorks.test.jsx` (and `Projects.test.jsx` for the rendering),
      then the two changes (Sonnet implementer).
- [x] Targeted tests, lint, format, build, entry-chunk check, screenshots at 390 px and desktop.
- [x] Projects visual baselines from `update-visual-baselines.yml` on this branch.

## Ship notes

No migration, secret or new dependency. Smoke pins the two pages' status and the tour's prerendered title,
none of which change. Rollback is a revert.
