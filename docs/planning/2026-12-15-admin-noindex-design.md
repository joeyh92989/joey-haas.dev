---
type: design
status: done
pr: 1165
issue: 1163
epic: 366
kind: fix
mode: auto
---

# Admin pages without a trailing slash are not noindex (#1163)

## Root cause (probed on production, 2026-12-15)

The build writes the prerendered admin heads (with `<meta name="robots" content="noindex">`)
to `dist/admin/closet/trips/index.html` and so on. Render serves an existing file before any
rule, so `/admin/closet/trips/` returns that file. `/admin/closet/trips` has no file and, unlike
the public pages, no per-page rewrite in the static service's `routes`
(they cover `publicRoutes` only), so the catch-all `/* -> /index.html` serves the generic
SPA shell: no robots meta. `curl -sI https://joey-haas.dev/admin/closet/trips` shows no
`x-robots-tag`; the same response carries the `/*` security headers, so `headers` rules do apply
to the catch-all response.

## Options

| Option | Cost |
|---|---|
| One rewrite per admin route to its prerendered file | ~25 rules (the review counted ADMIN_ROUTES) to keep in step with the admin route list; a rewrite to a missing file serves an empty 200 (seen 2026-10-19) |
| `X-Robots-Tag: noindex` header on `/admin` and `/admin/*` | Two `headers` entries; covers every current and future admin URL, either URL form |

## Fix

Two static-site `headers` entries in `render.yaml` (`/admin`, `/admin/*`), `X-Robots-Tag: noindex`,
plus (added after the Gemini review) two `routes` rewrites, `/admin` and `/admin/*` to
`/admin/index.html`, ahead of the catch-all. The build always writes that file with the noindex meta,
and existing files are served first, so the slash forms are unchanged. The rewrites do not depend on
how Render orders headers against rewrites; the headers do not depend on the build. Either alone
fixes the issue. No envVars, secrets, plan, build commands or API service change.

## Verification

- `render-headers.test.mjs` pins the two entries and that `/*` carries no robots header.
- `scripts/smoke.sh` checks both URL forms of the admin closet routes (header or meta) and
  that `/shelf/watched` is not noindex.
- After deploy: see the PR body.

## Second opinion

Gate: final review (B-tier: render.yaml is infra/deploy). Model: gemini-4-neon-high. Conversation:
22f849f1-9c28-4ff0-a70d-549b622c3803. Verdict: fix first. No denied actions reported.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | Whether Render matches header rules on the request path or the rewritten path is unverified; the `/*` probe cannot tell | accepted, verified true (`/*` matches both): added the `/admin` and `/admin/*` rewrites to `/admin/index.html`, so the fix no longer depends on it. Header kept as defense in depth |
| 2 | Important | `/admin/*` may not match multi-segment paths on Render | noted: unverified. Render's `/*` catch-all already serves multi-segment paths, so `*` is multi-segment in `routes`; smoke checks `/admin/closet/trips/new` in both forms and will show it |
| 3 | Important | `curl \| grep -q` under pipefail can give false fail/pass | accepted: smoke captures one response, then greps it |
| 4 | Important | `is_noindex` ignores status and curl failure; HEAD vs GET | accepted: single GET, curl failure or non-200 is a FAIL, including for the indexable checks |
| 5 | Important | Smoke blind spots (header masks meta, no dynamic route, indexable control is not the catch-all) | partly accepted: dynamic `/admin/collection/<id>` and `/` indexable control added; rejected "require the header on slash forms", since the issue accepts header or meta |
| 6 | Important | Test negative check narrow; `header()` escapes only the first `*` | accepted: all `*` escaped, test asserts the full set of X-Robots-Tag paths |
| 7 | Minor | Doc misstates rule count; omits the 2-rule rewrite option | accepted: this section and the Fix section |
| 8 | Minor | robots.txt `Disallow: /admin` stops crawlers reading noindex; README stale | README accepted; robots.txt kept as is (existing decision, and exposure is only the empty shell): noted |
