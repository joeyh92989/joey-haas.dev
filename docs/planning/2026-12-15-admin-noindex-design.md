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
| One rewrite per admin route to its prerendered file | ~10 rules to keep in step with the admin route list; a rewrite to a missing file serves an empty 200 (seen 2026-10-19) |
| `X-Robots-Tag: noindex` header on `/admin` and `/admin/*` | Two `headers` entries; covers every current and future admin URL, either URL form |

## Fix

Two static-site `headers` entries in `render.yaml` (`/admin`, `/admin/*`), `X-Robots-Tag: noindex`.
No envVars, secrets, plan, build commands or API service change. The existing meta tags stay.

## Verification

- `render-headers.test.mjs` pins the two entries and that `/*` carries no robots header.
- `scripts/smoke.sh` checks both URL forms of the admin closet routes (header or meta) and
  that `/shelf/watched` is not noindex.
- After deploy: see the PR body.
