---
type: plan
status: done
pr: 770
kind: feature (removal)
mode: auto
---

Spec: [2026-12-06-remove-blog-til-design.md](2026-12-06-remove-blog-til-design.md)

# Plan: remove the Blog and TIL sections

Two agents, disjoint by file. Task 3 waits for 1 and 2.

### Task 1: frontend app and build (Sonnet)

Files: `frontend/src/**`, `frontend/scripts/**`, `frontend/index.html`, `frontend/posts/`,
`frontend/notes/`, `frontend/package.json` (only if needed).

1. Delete `pages/Blog*.jsx`, `BlogPost*`, `Til*`, `TilNote*` with their tests,
   `content/posts.js`, `content/notes.js`, `frontend/posts/` and `frontend/notes/`.
   `PostMeta.jsx` and the `BlogPosting` JSON-LD go only if grep shows no other consumer.
2. `App.jsx`: remove imports, the four routes and the `how-spine-works` redirect.
3. Nav: `navMore.js` (`hasNotes`), `RootLayout.jsx` (`navItems(hasPosts)` and the counts),
   `SiteFooter.jsx` (TIL link and RSS link). Simplify the signatures instead of passing `false`.
4. `Home.jsx`: remove the latest-post card. `spine.js:21`: remove the "long version" link.
   `Colophon.jsx:45-49` and `projects.js:62,66`: copy edits through the `writer` agent.
5. Search: `pages.js` (`BLOG_PAGE`, `TIL_PAGE`, `hasPosts` params), `searchIndex.js` groups,
   `SearchDialog.jsx`, `build-search-index.mjs` (posts and notes inputs; trips stay).
6. Build: `generate-rss.mjs` keeps only `changelog.xml`; `markdown-lib.mjs` drops
   `BLOG_GUIDS`, `rssFeed`, `writeFeed` if nothing else uses them; `prerender.mjs` and
   `prerender-lib.mjs` drop posts, notes, the feeds and the `/blog` flag; `og-card.mjs` drops the
   `blog` and `til` kinds; `index.html` drops the feed link; `stats.js` labels.
7. Update every test that grep finds (`designConsistency`, `pages.test`, `SearchDialog*`,
   nav, footer, Home, Colophon, the scripts' tests).

Acceptance: `grep -rniE "/blog|/til\b|posts\.js|notes\.js"` under `frontend/src` and
`frontend/scripts` finds only trip/changelog-unrelated hits that are explained; `npm test`
is green; `VITE_DAILY_SALT=local npm run build` passes and `dist/` has no `blog/`, `til/`,
`feed.xml`, `og/blog`, `og/til`; `dist/changelog.xml` still exists.

### Task 2: infra, backend, e2e, docs (Sonnet)

Files: `render.yaml`, `scripts/smoke.sh`, `backend/analytics.py`,
`backend/tests/test_analytics.py`, `frontend/e2e/**`, `frontend/changelog.md`, `README.md`,
`frontend/scripts/README.md`, `frontend/CLAUDE.md`.

1. `render.yaml`: remove the `/blog…` and `/til…` rules and the header comment about them; add
   redirects `/blog`, `/blog/*`, `/til`, `/til/*` → `/`, placed before the SPA catch-all.
2. `smoke.sh`: remove the `/feed.xml`, `/til/feed.xml` and `/til` title checks; add the 301
   check. Keep the shelf feeds check.
3. `analytics.py` and `test_analytics.py`: drop the paths, retarget the `/blog/../admin`
   traversal case at a live prefix, fix the route-list assertion at `:404`.
4. e2e: `routes.js`, `prose.spec.js`, `verify.spec.js`, `visual.spec.js` (drop the `post`
   entry and its four baseline PNGs), `followups-598.spec.js`, `site-mocks.js`,
   `sitemap-sample.js`. `e2e/tools/` only where an import would break.
5. `changelog.md`: links to plain text; new `## 2026-12-06` entry, drafted by `writer`.
6. Docs: README routes table and the "Writing a blog post" / "Writing a TIL note" sections,
   `frontend/scripts/README.md`, `frontend/CLAUDE.md`.

Acceptance: `cd backend && ./.venv/bin/pytest tests/test_analytics.py` green; `bash -n
scripts/smoke.sh`; `render.yaml` parses.

### Task 3: whole-branch check

Build, `npm test`, `npm run e2e` locally; final review; PR.

## Ship notes

- No migration.
- After the deploy: smoke, then check Render's static-site routes for leftover `/blog` and
  `/til` rewrites (Blueprint sync note above).
- Before merge: delete the 9 stale Render dashboard rules (rewrites `/blog`, `/blog/how-my-shelf-works`,
  `/til`, the four `/til/<slug>` rewrites, and the redirect `/blog/how-spine-works`). Safe: those paths
  then fall to the SPA catch-all, which still serves the old pages until the new build is live.
