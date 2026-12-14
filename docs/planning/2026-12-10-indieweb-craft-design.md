---
type: design
status: planned
kind: UI / UX (public pages) + architectural (first moderated public write), additive migration
mode: gated
---

# IndieWeb and portfolio craft (epic #824, spike #825)

Decisions from spike #825. Line numbers are from `main` at `ef17ed80`.

## What exists

- **One public write today**, `POST /api/track` (`analytics_routes.py:90-140`), guarded by
  design: 1 KB body cap, strict field validation, a bot user-agent filter
  (`is_automated`), and an in-memory per-IP-hash `DailyCap` (`analytics.py`). No rate
  limiter, honeypot or captcha exists anywhere. `origin_check` refuses foreign-origin
  writes but passes requests with no Origin (curl), so it is not a bot guard.
- CSP allows `connect-src` to the API but `form-action 'self'`: a form must submit with
  `fetch`, not a native action.
- **Invariant:** public pages other than `/shelf*` and `/stats` make no API calls
  (root `CLAUDE.md`). A form under `/shelf` stays inside it.
- Admin badges exist for intake counts (`AdminLayout.jsx:77-93`, `adminAreas.js`); no
  public-content approve/reject screen exists.
- No microformats or `rel="me"` anywhere. Tailwind v4 has an `h-*` utility family, and
  `tailwind-merge` may treat `h-card`/`h-entry` as height classes and drop them when merged
  with another `h-*`: unverified, so a test checks it.
- `/colophon`'s architecture figure (`ArchitectureFigure.jsx`) is an inline SVG with
  `role="img"`; its figcaption `<ol>` (`content/architecture.js`) is the text alternative.
  `/shelf/how` stops have anchors `#stop-1`…`#stop-9`. `/stats` figures are in the
  `site-stats` snapshot.
- A new static page touches `STATIC_PAGES`, `App.jsx`, a page module, a `render.yaml`
  rewrite, `analytics.py` `_EXACT_PATHS` (a test enforces it), the footer, and the
  changelog; smoke should check its `<title>`, since the SPA catch-all returns 200.

## Decisions

> **Trimmed 2026-12-11:** #770 removed the Blog and TIL sections, so the `h-entry`/`h-feed` half of D6 and the TIL links in D7 are dropped (see #866, #867).

### D1. One submissions table; "Recommend a game" first, guestbook deferred

`public_submissions` (id, kind `game | comic | guestbook`, title, by_name NULL, message
NULL ≤ 500 chars, status `pending | approved | rejected`, ip_hash, created_at,
decided_at). Additive migration. v1 ships the `game` kind only: a visitor suggests a game
with an optional name and a short why. Nothing they write is ever shown publicly in v1:
approval just means "Joey saw it and liked it" (it may lead to a want-list entry by hand).
The guestbook, which *publishes* visitor text, is `deferred`: it needs display rules and
an abuse review on top.

### D2. Spam guards, cheapest first, no third-party captcha

1. Nothing publishes without approval (and in v1 nothing publishes at all).
2. Body cap and strict validation (copy `_read_capped` / `normalise`).
3. A honeypot field and a minimum fill time (a signed timestamp in the form).
4. Per-IP-hash daily cap, reusing `DailyCap` moved to a shared module; a site-wide daily
   total.
5. The `is_automated` user-agent filter.

Turnstile or hCaptcha are out: a third-party script contradicts the site's "no third
parties" line on `/colophon` and `/stats`. Revisit only if the queue fills with spam.

### D3. The form lives on `/shelf`, not a new top-level page

A "Recommend a game" disclosure on `/shelf` (an existing API-using page), posting with
`fetch`, an idempotency key, and the existing waking copy for a cold API. No change to the
no-API invariant.

### D4. Moderation: an admin queue with a badge

`/admin/site/submissions`: pending first, Approve / Reject with Undo (no browser confirm),
a `submissions` badge count beside the intake badges.

### D5. `/uses` and `/blogroll` are static content pages; Joey writes the content

Both are static modules in `content/`, with the new-page checklist. Content comes from
Joey (via `sdlc-writing`); `/uses` lists personal tools only: **no employer tools or
detail** (standing rule). Each story is `needs-joey` until its content exists.

### D6. Microformats: h-card, rel="me", h-entry, h-feed; Webmention deferred

`h-card` on Home's hero and About (name, url, photo; no email), `rel="me"` on the GitHub
and LinkedIn links, `h-entry` on `BlogPost` and `TilNote` (`p-name`, `dt-published`,
`e-content`, `u-url`), `h-feed` on Blog and TIL. A test confirms the classes survive the
class-merge helper; if not, apply them outside it. Receiving Webmentions (a second public
write, a verification fetch, a queue for the cold API) is `deferred`.

### D7. Colophon: links in the caption, the SVG stays decorative

Interactive SVG nodes inside `role="img"` would be hidden from assistive tech. Instead each
caption step gains "See" links: the nightly step to `/shelf/how#stop-7`, the snapshot
step to `#stop-8`, the figures to `/stats`, and a TIL note where one matches. The SVG
highlights the matching node while its caption step is hovered or focused (a decoration,
not the way in).

## Stories (sub-issues of #824, in build order)

1. **IndieWeb: microformats and rel="me"** — D6 markup with a parse test (an mf2 parser as
   a dev dependency, or a class-presence test); the class-merge check.
2. **IndieWeb: Colophon steps link out** — D7, with the hover/focus highlight and its
   reduced-motion behaviour. Changelog entry.
3. **IndieWeb: /uses page** (`needs-joey`: content) — D5 and the new-page checklist, smoke
   title check. Changelog entry.
4. **IndieWeb: /blogroll page** (`needs-joey`: content) — same shape as 3. Changelog entry.
5. **IndieWeb: submissions table and public route** — migration, `POST
   /api/public/submissions` with the D2 guards, `DailyCap` moved to a shared module, tests
   for each guard.
6. **IndieWeb: Recommend a game form and admin queue** — D3 and D4, badge, e2e on both
   sides. Changelog entry. Waits on 5.
7. **IndieWeb: guestbook** (`deferred`).
8. **IndieWeb: Webmention receiving** (`deferred`).

## Ship notes

One additive migration (story 5). Stories 3 and 4 add public routes (render.yaml rewrites,
analytics paths): name the smoke title checks in their plans. Story 5 is the site's first
visitor-text write path: run `/security-review` on it.

## Smoke check

Stories 3-4: each page returns its own `<title>`. Story 5: a malformed submission is
refused with 422, and an empty body is not stored.
