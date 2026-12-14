---
type: design
status: done
pr: 770
kind: feature (removal)
mode: auto
---

# Remove the Blog and TIL sections

## Problem

`/blog` has one real post (plus a draft example) and `/til` has four notes. Two sections
that are nearly empty look worse than having no sections, and they still cost something to
keep: render rules, feeds, smoke checks, nav logic, search groups and e2e baselines. Joey's
call: remove both.

## Scope

**In**
- Delete the pages, content, content modules and tests for Blog and TIL.
- Remove them from nav, footer, Home, search, prerender, OG cards, the sitemap, feeds,
  `render.yaml`, `smoke.sh`, the analytics path allowlist, e2e and docs.
- Redirect old URLs so shared links still land somewhere.

**Out**
- Shared markdown machinery that trips still use stays: `vite-plugin-markdown.js`,
  `lib/markdownEntries.js`, `readPublished`, `excerpt`, `post-body.css`, `prose-classes.js`,
  the `travel` OG kind.
- `/changelog.xml` and the shelf feeds (`/shelf/feed.xml`, `/spine/feed.xml`) stay.
- Historical specs in `docs/planning/` stay as they are.
- Analytics rows already stored for `/blog*` and `/til*` stay. No migration.

## Solution

```mermaid
flowchart LR
  old["/blog, /blog/*, /til, /til/*"] -->|render.yaml 301| home["/"]
  feed["/feed.xml, /til/feed.xml, /blog/feed.xml"] -->|no longer built| gone["404 / SPA fallback"]
  cl["/changelog.xml"] --> stays["kept"]
```

## Decisions and tradeoffs

| Decision | Why | Cost |
|---|---|---|
| Delete, don't hide | Empty-but-hidden code still costs upkeep, and it was hiding that caused the problem | Bringing them back means a revert |
| Old URLs **301 to `/`** with `render.yaml` redirects `/blog`, `/blog/*`, `/til`, `/til/*` (my call) | Links in job applications or old shares land on the site, not on a blank SPA 404 | A visitor doesn't land on a specific page |
| Drop the post-level feeds (`/feed.xml`, `/til/feed.xml`, `/blog/feed.xml`) and `<link rel=alternate>` (my call) | Their only content was blog and TIL | Any subscriber's feed goes quiet |
| Tour's "The long version" link (`content/spine.js:21`) is **removed** (my call) | Its target was the post | The Tour loses its long-form link |
| Home's "latest post" record card is **removed** (my call) | Nothing left to show | Home has one card fewer; check layout on phone and desktop |
| Old changelog entries keep their text; links to `/blog…` and `/til` become plain text, plus a new dated entry for the removal (my call) | No dead links on `/stats`, and the history stays honest | A small edit to past entries |
| Analytics: drop `/blog`, `/til` from `_EXACT_PATHS` / `_PATTERNS` and the `stats.js` labels | Those paths now redirect, so no new hits | Old rows show under an unlabelled path on `/stats` if they're still in the window |

**Render note** (memory: Blueprint sync keeps removed routes): the old rewrite rules for
`/blog…` and `/til…` may stay live in the dashboard after the sync. The new redirects use the
same sources, so check the static site's Redirects/Rewrites after deploy and delete any
leftover `/blog` or `/til` rewrite that is ordered before them.

The 9 stale dashboard rules (rewrites `/blog`, `/blog/how-my-shelf-works`, `/til`, the four
`/til/<slug>` rewrites, and the redirect `/blog/how-spine-works`) are deleted in the Render
dashboard **before merge**. That is safe: those paths then fall to the SPA catch-all, which
still serves the old pages until the new build is live.

## Sources

- The researcher map of every reference (this session); `CLAUDE.md`, `frontend/CLAUDE.md`.
- `render.yaml:66-89`, `scripts/smoke.sh:67-139`, `backend/analytics.py:75-110`,
  `frontend/scripts/generate-rss.mjs:18-72`.

## Open questions

None blocking. Joey can override any "my call" above.

## Smoke check

`scripts/smoke.sh` pins `/feed.xml`, `/til/feed.xml` and the `/til` title. This PR removes
those checks and adds one: `GET /blog`, `/til` and one old deep path each answer 301 with `Location: /`. The
first deploy after merge exercises it.
