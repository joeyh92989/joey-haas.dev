---
type: plan
status: done
kind: feature (public markup)
mode: auto
---

# IndieWeb: microformats and rel="me" (#866, epic #824)

Design: [`2026-12-10-indieweb-craft-design.md`](2026-12-10-indieweb-craft-design.md) D6
(trimmed 2026-12-11: no `h-entry`/`h-feed`, the Blog and TIL sections are gone).

## Problem

The site has no machine-readable identity: IndieWeb tools and parsers cannot tell who it
belongs to or which profiles are the same person.

## Scope

In: `h-card` on Home's hero and on About (`p-name`, `u-url`, `u-photo`; no email),
`rel="me"` on the GitHub and LinkedIn links wherever they render (ContactLine, SiteFooter,
Home/About), and a test.

Out: `h-entry`/`h-feed`, Webmention (#873), any visible change.

## Decisions

- **Markup only, no visual change (my call).** Classes are added beside the existing ones;
  if the photo is not already an `<img>` in the hero/About block, use `u-url`+`p-name` and
  skip `u-photo` there rather than adding a visible image. Say which in the PR.
- **rel (my call):** combine with whatever `rel` is already on the link
  (`noopener noreferrer` stays) so the result is e.g. `rel="me noopener noreferrer"`.
  Put it in one place: the profile link data in `content/profile.js` or the component that
  renders profile links, not per call site.
- **Class merging:** if a microformat class goes through the class-merge helper (`cn` /
  tailwind-merge), the test proves it survives. If it does not survive, apply it outside
  the helper.
- **Test (my call):** a class-presence test in the existing `Home.test.jsx` and
  `About.test.jsx` (find the `.h-card` root, then `.p-name`, `.u-url` inside it, and that
  no `u-email` exists), plus `rel` contains `me` on both profile links. No new dev
  dependency for an mf2 parser.

## Tasks

1. h-card on Home hero and About, with tests.
2. rel="me" on GitHub and LinkedIn links, with tests (ContactLine/SiteFooter tests as
   relevant).
3. `npm run lint`, vitest on touched files, `npm run build` (prerender/entry-chunk guard
   must stay green). Visual baselines should not change; if CI's visual job differs,
   investigate rather than regenerate.

## Ship notes

No migration. No smoke change (prerender writes head only).

## Re-plan after the finish review (scope growth, auto)

The Opus review parsed the rendered DOM: the markup is right, but it exists only after
JavaScript runs. `index.html` serves an empty `#root` and the prerender writes the head
only, so mf2py, Bridgy, IndieAuth and Mastodon's link check (none run JS) see no h-card
and no rel=me. That leaves the issue's problem unsolved, so the fix joins this PR:

1. **rel=me in the head of every prerendered page** (`<link rel="me" href=…>` for GitHub
   and LinkedIn, read from `content/profile.js`, through `headTags`/`renderHead` in
   `scripts/prerender-lib.mjs`), with a `prerender-lib.test.mjs` case.
2. **A static h-card in `#root` for `/` and `/about` only**, written by the prerender:
   `<div class="h-card" hidden>` holding `<a class="u-url u-uid p-name"
   href="https://joey-haas.dev/">Joey Haas</a>`, the two profile links as `u-url` with
   `rel="me"`, and on `/about` the photo as `u-photo` (its built asset URL, if the
   prerender can resolve it; else leave it out). `hidden` because it would otherwise
   flash before the app boots; `createRoot().render` replaces it (`main.jsx` uses
   `createRoot`, not hydration). No email. Test that it is written for those two routes
   only and that every other route's `#root` is unchanged.
3. **The site's own URL in the client-side cards:** `<data className="u-url u-uid"
   value="https://joey-haas.dev/" />` first inside both cards (from one constant, e.g.
   `profile.siteUrl` if one exists, else add it).
4. **Guard against Tailwind height classes inside a card:** a test asserting no class
   matching `/^h-(?!card$)/` sits on or inside `.h-card` on Home and About (Tailwind's
   `h-full` would parse as an mf2 root and capture properties), and a one-line note in
   `frontend/CLAUDE.md`.

Out (Joey's action, not code): set the GitHub profile's website to https://joey-haas.dev
so the GitHub rel=me verifies; LinkedIn never emits rel=me and cannot verify.
