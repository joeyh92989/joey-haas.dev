---
type: design
status: done
issue: 1068
pr: 1245
epic: 933
kind: feature (backend, additive migration, job route)
mode: auto
---

# Watching: the streaming pool job (#1068)

Story 9 of epic #933. Spike: `2026-12-14-watching-spike-findings.md` (decisions 6, 7, 8 and the pool
budget). Needs the production TMDB key to do anything live; until then the route answers `skipped`.

## Scope

- Migration **0049** (revises 0048; no open PR or branch claims 0049): `streaming_pool`,
  `(media_type, tmdb_id)` primary key, `snapshot` JSONB, `services` JSONB list, `last_seen_at`,
  `detail_fetched_at` (null: waiting for detail). Additive; downgrade drops the table.
- `TmdbSource.discover` per service and type, `flatrate`, US, five pages; `TmdbSource.fetch_title`;
  `_get` retries once on a 429 or 5xx.
- `watching_pool.py`: a pure build step and a one-transaction writer. `watching_pool_routes.py`:
  `POST /api/watching/jobs/pool`.
- `JOB_ROUTES`, `test_job_token.py` (`EXPECTED`, `_real_app()`), `nightly.yml` (weekly block, early,
  `watching_pool` force input), docs.

Out of scope: the queue (story 10), anything that reads the pool, the key itself (Joey sets it on Render).

## Decisions

1. **Services** are `POOL_SERVICES` in `sources/watching_providers.py`, built from `BASE_PROVIDER_IDS`:
   `prime` (9 and 2100, OR-joined in one query), `hbo_max` (1899), `disney_plus` (337). The keys are the
   `where_watched` values. Each service and type is its own discover, so `services` is known with no
   detail call.
2. **Movie discover has no recorded fixture.** TV is parsed against `discover_tv_*.json`. The film parser
   reads `title`, `original_title` and `release_date` (TMDB's discover-movie reference); every other
   field is shared with TV. Its test uses the TV page re-keyed to those names, which proves the mapping
   only. Noted in `sources/README.md`; replace with a recorded page when a key exists.
3. **Snapshot** starts as the discover row (title, year, poster, vote average and count, popularity,
   language, genre ids). A detail fetch adds the film or TV detail's metadata and stamps
   `detail_fetched_at`. Rebuilds keep stored detail and refresh the discover fields.
4. **Detail budget:** at most 200 per run. Order: titles with no detail, most popular first; then details
   older than 30 days, oldest first. One failed detail is skipped; a 429 that survived the retry, five
   failures in a row, or 240 s of the detail phase end it (the rest wait a week), so a run stays well
   inside the 600 s curl timeout.
5. **Failed run keeps last week's pool.** Nothing is written until discover is complete. A discover
   failure, or a build with no titles at all, is a 502 (an empty answer never wipes the pool). The write
   is delete-all and insert in one transaction, rolled back on error. A title on no service any more
   leaves the pool. A (service, type) whose first discover page is empty is also a failure (502,
   old pool kept) rather than carrying that service's old rows forward: simpler to test, and it
   cannot silently drop a service.
6. **Route:** admin router (`require_admin`; the job token passes on `JOB_ROUTES` only). Unconfigured TMDB
   is 200 `{ok: true, skipped: "tmdb not configured"}` before the lock and any write. A held lock is a 409.
   `db.release_transaction` runs after the read of the stored pool and before the first TMDB call (#645;
   the transaction guard in the tests would fail otherwise). No model call. No secret or `render.yaml`
   change.
7. **Retry:** one more attempt on a 429 or 5xx after `RETRY_DELAY` (1 s, or a numeric `Retry-After`
   capped at 5 s; negative, non-finite or non-numeric values use the 1 s default). A 4xx other than 429 is not retried.
8. **nightly.yml:** `call watching-pool 600 /api/watching/jobs/pool` inside `if [ "$weekly" = true ] ||
   [ "$FORCE_WATCHING_POOL" = true ]`, right after `closet-week`. A skipped answer has `ok: true`, so the
   step counts as ok.

## Files

`backend/migrations/versions/0049_streaming_pool.py`, `backend/models.py`, `backend/sources/tmdb.py`,
`backend/sources/tmdb_discover.py`, `backend/sources/watching_providers.py`, `backend/watching_pool.py`,
`backend/watching_pool_routes.py`, `backend/main.py`, `backend/core/auth.py`, `.github/workflows/nightly.yml`
and its README, `backend/README.md`, `backend/CLAUDE.md`, `backend/sources/README.md`.

## Tests

- `test_migrations.py`: the 0049 up, down, up cycle (columns, key, check, additive count).
- `test_tmdb_discover.py`: TV discover on the recorded page, the movie mapping, discover's query
  parameters, the retry (429, 500, 503 retried once; a second failure raises; a 404 is not retried).
- `test_watching_pool.py`: services per discover, detail planning (new first, stale after 30 days, the
  cap), build rows, the build over a fake source (30 calls, a failed or limited detail, empty and failed
  discover), the swap and its rollback, and the route end to end on a MockTransport with the recorded
  pages (the #645 guard watches it), 409, skipped, 502 keeps the pool, 401.
- `test_job_token.py`: `EXPECTED`, `_real_app()`, the token opens the route.
- No test calls the network; no model call exists.

## Second opinion

Gate: final review (catch-up 2026-12-21, batched with PRs #1245, #1247, #1239). Model: gemini-4-neon-high. Conversation: 9d1531bd-ffa9-4cdd-a047-6eeea4611984. Verdict: fix first. No denied actions. Gemini could not run pytest, alembic or reach TMDB, so migration behavior and live movie discover were not checked. Dispositions were verified by reading main (a2218df5); nothing was reverted or fixed in this run.

| Finding | Severity | Disposition |
|---|---|---|
| `build_pool` leaves `replace_pool` unguarded (500 on a DB failure) and returns `str(error)` in the 502 detail | Important (Gemini), Minor (checked) | noted: a DB failure should be a 500; the detail is job-token only; nightly treats any non-200 as a warning |
| `_get` retries 429/5xx but not timeouts; the retry adds up to 15 s to interactive search | Important (Gemini), Minor (checked) | noted: bounded and intended |
| `DETAIL_DEADLINE` does not cover discover (worst case over the 600 s job timeout) | Important (Gemini), Minor (checked) | noted: needs 30 consecutive slow, rate-limited calls; any discover failure aborts the build |
| `build_rows` merges the stored snapshot first, so stale keys persist and a 30-day-old `community_score` shadows discover | Important (Gemini), Minor (checked) | noted: the 30-day detail refresh is the design |
| Season fallback in `fetch_tv` can double calls; a `SourceError` drops that show's detail | Important (Gemini), Minor (checked) | noted: failure skips one title and counts toward `DETAIL_FAILURE_LIMIT`; capped by `DETAIL_CAP` |
| Movie discover parsing unverified against a real response (re-keyed TV fixture) | Important | accepted: bug #1284 |
| Dead `if not candidates` check; `setdefault` keeps the first service's snapshot | Minor | noted |
| Migration 0049 has no CHECKs on `tmdb_id`, JSONB shape | Minor | noted: only `watching_pool.py` writes the table |
