---
status: planned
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
