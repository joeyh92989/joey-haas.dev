---
type: plan
status: done
pr: 1274
issue: 1271
epic: 366
kind: tooling + doc
mode: auto
---

# Check live Render routes against render.yaml (#1271)

## Problem

Render's blueprint sync never deletes a static-site route (learning 2026-12-11). A PR that removes a rewrite from
`render.yaml` leaves the live route serving; #1268 (hide Kitchen) shipped with a stale `/kitchen` rewrite and the
post-deploy smoke went red.

## Design

`scripts/render-routes-diff.sh`, read-only, same local Render API access as `scripts/render-logs.sh`
(`RENDER_API_KEY` from the environment, never written anywhere; exit 2 when unreadable).

- **Live side:** `GET https://api.render.com/v1/services/srv-da3u2m8ae00c73983rt0/routes?limit=100`, following the
  `cursor` of the last entry until a page returns fewer than `limit`. GET only: the script contains no other HTTP
  method, and a test greps for `-X`, `--request`, `POST`, `PATCH`, `PUT` and `DELETE` to keep it that way.
- **File side:** the static service's `routes:` block in `render.yaml` (the service with `runtime: static`), parsed
  with python3 standard library only (no PyYAML): each `- type:` item with its `source` and `destination`.
- **Compare:** a route is the triple (type, source, destination); priority and id are ignored (the order is the
  file's, and Render assigns ids). Print two sections, `live but not in render.yaml` and `in render.yaml but not
  live`, with the Render route id on the live-only lines (what a human would need to delete it; the script never
  deletes). Exit 0 = same, 1 = differ, 2 = could not read. Also print a one-line count summary on stderr.
- **Never mutates:** no DELETE, POST, PATCH or PUT. Reporting a stale route is as far as it goes; deleting is a
  production change that needs Joey's OK.
- **Order check, not only membership:** out of scope (issue asks for sets); noted as a possible follow-up.

## Tests

`scripts/render-routes-diff.test.sh` against a fake `curl` on PATH (same pattern as `merge-train.test.sh`), fixtures in
a temp dir: identical, live-only, file-only, both, pagination over two pages, HTTP error (exit 2), missing key
(exit 2), and the GET-only grep. Added to the `scripts` CI job if that job lists tests by name.

## Docs

- `scripts/README.md`: table row, plus a section like the others (why, usage, exit codes, read-only).
- Repo `CLAUDE.md`: in `## Ship` Deploy line or a new `Routes:` bullet, and in the Debugging section: a PR that removes
  or changes a `render.yaml` route runs `./scripts/render-routes-diff.sh` after deploy; deleting a live route is a
  production change that needs Joey's OK first (auto mode stops).
- `docs/learnings.md` 2026-12-11 entry: one clause pointing at the script.

## Production run

Run once against production after the script landed (PR #1274, merge 6abc8399, 2026-12-19, GET only):

```
$ ./scripts/render-routes-diff.sh
27 live, 27 in render.yaml, 0 live-only, 0 file-only
(exit 0)
```

No difference: the stale `/kitchen` rewrite from #1268 was already removed from the live site.

## Reviews

Gemini plan gate: OWED (quota, until 2026-12-21). Final whole-branch review: Opus. Touches deploy tooling, so no
Gemini final review is possible until quota returns: OWED too.

## Files owned

`scripts/render-routes-diff.sh`, `scripts/render-routes-diff.test.sh`, `scripts/README.md`, `CLAUDE.md`,
`docs/learnings.md`, `.github/workflows/ci.yml` (only if tests are listed by name).

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1274 merged as 6abc8399). Model: gemini-4-neon-high. Conversation: d4c48db2-0211-4575-9324-8c252a1fb815 (batched: PRs #1231, #1268, #1274). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed. All are CI, deploy-script or docs quality; none is a production fault today.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | The script runs after deploy, so it cannot stop the outage; a PR-time check would | Important (Gemini); Minor (a scope choice: the plan made it a read-only tool) | noted |
| 2 | The hand-rolled `render.yaml` parser has failure modes on valid YAML | Important (Gemini); Minor (a dev tool; the real file parses) | noted |
| 3 | Pagination does not encode the cursor and has no loop guard | Important (Gemini); Minor | noted |
| 4 | Routes compare as sets: duplicates and order are invisible | Important (Gemini); Minor | noted |
| 5 | The test never parses the real `render.yaml` | Important (Gemini); Minor | noted |
| 6 | `RENDER_API_KEY` appears in curl's argv | Minor | noted |
| 7 | The GET-only test is brittle | Minor | noted |
| 8 | `SERVICE_ID` is hard-coded | Minor | noted |

Bugs filed: none.
