---
type: plan
status: done
issue: 851
epic: 816
pr: 1246
kind: architectural (new nightly batch step on the runner, job routes) + feature
mode: auto
---

# Closet cutouts: the nightly cutout job (#851)

Story 3 of epic #816. Design: `2026-12-10-closet-cutouts-design.md` (D1, D3). Storage and serving shipped in
#850 (migration 0048). Benchmark and Joey's verdict (2026-12-17, #849): `2026-12-17-closet-cutouts-benchmark-spike-findings.md`.

Gemini plan gate: skipped, the weekly quota is exhausted until 2026-12-21. Owed in
`~/.claude/docs/planning/gemini-owed.md` (risk: medium, widens what the job token can read and write).

## Problem

Garments have a stored cutout column and a `?variant=cutout` route, but nothing fills it. Per D1 the work runs on the
GitHub runner (rembg needs ~1.5 GB; Render free has 512 MB), not on Render.

## Scope

In: four job routes, the runner script `backend/scripts/cutouts.py` with the quality gate, the nightly step, docs.
Out: tiles and boards (#852), the owner switch (#850, shipped), a Render dependency, any new secret or Render change.

## Decisions (all "my call" unless Joey's verdict)

- **Where it runs:** the existing `nightly.yml` job on the GitHub runner, with the existing `JOB_TOKEN`. No new secret,
  no Render plan or env change (checked: design D1 and Ship notes say so). **Stop condition not met.**
- **Model (Joey's verdict):** `u2net` via `rembg[cpu]`, Apache-2.0, ~0.7 s and ~1.5 GB per image. Pin the rembg version
  and the model name in the script; the step installs `rembg[cpu]` on the runner only.
- **Gate (Joey's verdict, D3):** reject when the foreground (alpha above 50%) is under 8% or over 85% of the frame, when
  more than 4 connected parts each exceed 0.5% of the frame, or when the largest part is under 85% of the foreground.
  Touching the border is not a gate. Pure Pillow on a downsampled alpha (long edge 200), so the logic is unit-tested in
  the backend suite without rembg or numpy.
  Note 2026-12-30 (#1281): for `shoes` the two largest parts are counted together against the 85%; the pending list
  carries each garment's `category` for it.
- **Cap:** 25 a night (env `CUTOUT_CAP`, workflow_dispatch input `cutout_cap`), oldest garments first, so the first
  nights drain the closet.
- **Rejected stays rejected:** a gate failure or a rembg exception on a photo sets `cutout_state = rejected` (no bytes),
  so one bad photo cannot take a slot every night. A replaced photo resets it to `none` (#850), which retries it.
- **Race:** the pending list carries each photo's `md5` (computed in Postgres). The result POST sends it back; the API
  409s when the photo changed meanwhile (replaced), and the job skips it.
- **Visibility (Joey: never widen):** a cutout is only ever served by `GET /api/closet/garments/{id}/image?variant=cutout`,
  the admin-session route that already gates the photo (#850). The job routes are token-only and not readable by the
  public; no public route, snapshot or board gains a cutout. A test pins that the cutout answers 401 signed out.
- **Run record:** `closet_settings["cutout.last_run"]` (like `tag.last_run`), read through `GET /api/closet/status`.
  Deviation from the design's "catalogue_runs row for /admin/jobs": closet jobs keep their summaries in
  `closet_settings`, and `/admin/jobs` does not list them; following the closet pattern.
- **Failure model:** the step is `continue-on-error`, like the store walk; a failed night leaves garments `none`, retried.
  A 401 fails the run (configuration), exit 3 as in `walk_stores.py`.
- **Migration:** none.

## Solution

```mermaid
sequenceDiagram
  participant R as Runner (cutouts.py)
  participant A as API (job routes)
  R->>A: GET /api/closet/jobs/cutouts/pending?limit=25
  A-->>R: [{garment_id, photo}], remaining
  loop each garment
    R->>A: GET /api/closet/jobs/cutouts/{id}/photo
    R->>R: rembg u2net, gate, WebP with alpha, 800px
    R->>A: POST /api/closet/jobs/cutouts/{id}?photo=md5&result=ready|rejected (raw WebP body)
  end
  R->>A: POST /api/closet/jobs/cutouts/summary
```

Routes (new `backend/closet/wardrobe/cutout_jobs.py`, all added to `core.auth.JOB_ROUTES` and `tests/test_job_token.py`):

| Route | Does |
|---|---|
| `GET /api/closet/jobs/cutouts/pending?limit=` | up to `limit` (1-100) garments with a photo and `cutout_state = none`, oldest first, `{garment_id, photo, width, height, category}` (`category` null when untagged, #1281) plus `remaining` |
| `GET /api/closet/jobs/cutouts/{garment_id}/photo` | the stored WebP bytes |
| `POST /api/closet/jobs/cutouts/{garment_id}?photo=<md5>&result=ready\|rejected` | raw WebP body for `ready` (validated: WebP, has alpha, same width and height as the photo, at most 2 MB, state still `none`, md5 current); empty body for `rejected`. Bumps the garment's `updated_at` so ETags move |
| `POST /api/closet/jobs/cutouts/summary` | stores the run summary at `cutout.last_run` (declared before the `{garment_id}` route) |

## Tasks

1. **Backend routes (Sonnet).** Files: `backend/closet/wardrobe/cutout_jobs.py` (+ router registration in
   `closet/wardrobe/__init__.py`), `backend/closet/wardrobe/schemas.py`, `backend/closet/wardrobe/base.py`
   (`STATUS_KEYS`), `backend/closet/schemas.py` (`JobStatusOut`), `backend/core/auth.py`, `backend/tests/test_job_token.py`,
   `backend/tests/test_closet_cutout_jobs.py`, `backend/closet/wardrobe/__init__.py` docstring, `backend/CLAUDE.md`
   bullet. Acceptance: tests for each route (token ok, 401 without, md5 mismatch 409, wrong size 422, no alpha 422,
   state not `none` 409, rejected, summary stored and listed in `/status`, cutout still 401 signed out); the route
   and status-key pins updated.
2. **Runner script and workflow (Sonnet).** Files: `backend/scripts/cutouts.py`, `backend/tests/test_cutouts_script.py`
   (gate maths and the API loop with a fake transport; rembg is imported lazily and faked), `backend/scripts/README.md`
   section, `.github/workflows/nightly.yml` step "Cut out new closet photos" after the refresh step (installs
   `rembg[cpu]==<pinned>` plus the backend's Pillow floor, `timeout-minutes: 30`, `continue-on-error`, summary line,
   dispatch input `cutout_cap`), `.github/workflows/README.md` line. Acceptance: gate unit tests at each threshold; exit
   codes 0 / 1 / 3; the workflow lints (`actionlint` if present) and the step cannot fail the deploy steps after it.
   Disjoint from task 1; they run together.
3. Docs index: `python3 scripts/docs-index.py write`.

Changelog: none (no user-visible change until #852 shows cutouts).

## Ship notes

No migration. After merge the first cutouts need a real run: dispatch Nightly once (`cutout_cap` 5) and read the
summary at `GET /api/closet/status`; the gate was set outside the observed range, so re-check rejected counts on the
first night (findings, "D3"). Peak runner memory ~1.5 GB of 16 GB.

## Smoke check

Job routes answer 401 without the token (smoke already covers `/api/closet/...` as 401). No smoke change.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1246 merged as 3b8df1f4). Model: gemini-4-neon-high. Conversation: dd7e1e44-dcbe-4be7-adf0-a6dc9efc7a64 (batched: PRs #1234, #1246, #1260). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `GET /api/closet/jobs/cutouts/{id}/photo` lets `JOB_TOKEN` read any garment's private photo in any state, with no `no-store`; before this PR the token read no Closet photo | Critical (Gemini); Important (verified: it needs a leaked token, and the plan accepted a wider token read, but nothing limits it to pending garments) | accepted: confirmed in `cutout_jobs.py` (`cutout_source_photo`); bug issue #1278 |
| 2 | `nightly.yml` puts `JOB_TOKEN` in the env of the step that runs `pip install rembg[cpu]` with unpinned transitive dependencies | Critical (Gemini); Important (verified: wheels from PyPI, so it needs a compromised dependency) | accepted: confirmed in `nightly.yml` ("Cut out new closet photos"); bug issue #1279 |
| 3 | `_validated` decodes before the format and size checks, misses `DecompressionBombError`, and buffers the whole body | Important (Gemini); Minor (verified: only the job token can call it) | noted |
| 4 | Tests do not call the four routes with the job token | Important (Gemini); Minor (verified: the four routes are in `EXPECTED` in `test_job_token.py`) | noted |
| 5 | The step installs rembg every night even with nothing pending | Important (Gemini); Minor (verified) | noted |
| 6 | `OSError` marks a healthy photo `rejected`; an oversize encode counts as a runner failure | Important (Gemini); Minor (verified) | noted |
| 7 | `/pending` has no garment-status filter, so retired garments use nightly slots | Important (Gemini); Minor (verified) | noted |
| 8 | `CutoutSummary` is `extra="allow"` with no bounds | Minor | noted |
| 9 | The summary's `remaining` ignores failed and skipped garments | Minor | noted |
| 10 | Timeout and route docs drift (30 vs 20 minutes; smoke omits the four routes) | Minor | noted |

Bugs filed: #1278 (finding 1), #1279 (finding 2).
