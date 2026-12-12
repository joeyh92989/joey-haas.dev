# Learnings

### 2026-12-11 · lesson · Run the checks CI runs, over the whole tree, before a fix wave's push
#903 went red twice on things a local pass missed: a fix-wave line `ruff format --check .` rejects (the fixer ran it on one file), and a new Send button 36 px high that `verify.spec.js`'s 44 px tap-target check on `/shelf/games` refuses. A new control on a public page runs `verify.spec.js -g "tap targets"`; a backend change runs `ruff format --check .` from `backend/`.
PR #903

### 2026-12-11 · lesson · A re-raised DB error logs the visitor's text
The submissions route logged only the error type and re-raised, but `errors.py` `json_errors` then logged the traceback, and SQLAlchemy's `DBAPIError` message carries the bound parameters. On a route that stores visitor text, answer 503 and do not re-raise; a test with a failing session asserts a marker title is absent from `caplog`.
PR #902 · docs/planning/2026-12-11-recommend-a-game-design.md

### 2026-12-11 · lesson · A "nothing leaks" probe must assert each probed route answered 200
The submissions route's "nothing served back" test passed because `/api/public/diary` answers 422 without `?year`: an error body cannot leak anything. Assert the status of every probed path, or the test is vacuous. Likewise a smoke curl must send a browser UA, since `is_automated` silently answers curl's own UA.
PR #902

### 2026-12-11 · lesson · A test that takes [0] from a query ordered on a non-unique column is a latent flake
`test_closet_week_job.py` read "the" row as `rows(...)[0]`, ordered by `day` only, while the plan job writes several rows per day (one per occasion). Postgres returns tied rows in any order, so `main` went red on a frontend-only commit and the deploy was held. Read the row by its key (`day`, `occasion`, `bike`), or order by the full key; assert the tie exists so the test says why.
PR #900

### 2026-12-11 · lesson · An invisible element is still a grid item
An empty `<data>` added for microformats pushed About's grid down one row and reddened the visual baselines. Give such elements the `hidden` attribute; mf2 parsers still read them.
PR #891

### 2026-12-11 · lesson · test_schema_check.py pins the migration head
`backend/tests/test_schema_check.py` pins the head revision. Every new migration bumps it in the same PR, or backend-tests goes red. Name the file in the migration task's brief (it failed #225 and #443 before).
PR #892 · PR #225 · PR #443

### 2026-12-11 · lesson · A jsdom class assertion doesn't prove the colour
In the architecture figure the active edge's class was present, but a class-order conflict kept it grey. Check computed styles, or screenshots in Playwright, for state styling.
PR #895

### 2026-12-11 · lesson · A failed gh pr merge with green status was transient
`gh pr merge` failed with "GraphQL: Something went wrong" (and the REST PUT with "unexpected end of JSON") while GitHub status was green. One delayed retry about two minutes later merged it. Don't loop.
PR #893

### 2026-12-11 · lesson · A PR that conflicts with main runs no CI, and "no checks reported" is not green
#888 and #887 each added a bullet under the same `## 2026-12-11` heading; once one merged, the other conflicted and GitHub ran no workflow, so `gh pr checks` said "no checks reported" and a `--watch` loop exited at once (#731 did the same). Check `gh pr view <n> --json mergeable` before trusting an empty list, and expect the second of two same-day changelog PRs to need a rebase.
PR #887 · PR #888 · PR #731

### 2026-12-11 · lesson · An e2e helper must not act on a control its own action can hide
Taste Match's `pick()` cleared the search after each Add, but the fifth pick hides the search, so `fill('')` waited out the 30 s test on CI and passed locally by timing. Wait for the action's own result first, then touch the control only if it is still visible.
PR #888 · docs/planning/2026-12-11-taste-match-page-plan.md

### 2026-12-11 · lesson · Removing a route means deleting its live Render row, after checking render.yaml
Blueprint sync never deletes a static-site route. After #770, stale `/blog/…` and `/til/…` rewrites sat ahead of the new 301s and served empty 200s, and Deploy API's smoke went red (the CDN can hold the empty 200 about 5 minutes more). List the rules (`GET /v1/services/<id>/routes`; #770 found 8, not the 9 guessed) and delete the stale ones (`DELETE …/routes/<routeId>`) around the merge. First confirm `render.yaml` no longer declares them: the `/spine` rules look stale but are deliberate.
PR #770 · PR #828 · docs/planning/2026-12-06-remove-blog-til-design.md

### 2026-12-10 · lesson · A band above the 3D stage moves raw-coordinate canvas clicks
#802 put `SpineHeader` above `/shelf/3d`; two e2e-admin tests clicking `stage.boundingBox()` coordinates timed out below y=800. Centre the stage (`scrollIntoView({ block: 'center' })`) before measuring.
PR #802 · docs/planning/2026-12-10-bug-sweep-design.md

### 2026-12-10 · lesson · A per-model retry on a timeout lets one hung model eat the budget
#559's judgement walk retried a 120 s timeout on the same model inside a 242 s budget, leaving nothing for the next model. Retry only fast overloads on the same model; a timeout moves down the order.
PR #803 · docs/planning/2026-12-10-closet-judgement-order-design.md

### 2026-12-08 · lesson · Read the failed report's page snapshot before theorising
#800 took three unconfirmed hypotheses; the shard's report held the answer: `data/<hash>.md` is the aria snapshot at the failure, and it showed the heading present (data late under CI's software GL). Run `gh run download <run> -n playwright-report-admin-<shard>` first; a check right after load that needs fetched data gets the long timeout.
PR for #800 · docs/planning/2026-12-08-want-list-flake-design.md

### 2026-12-07 · lesson · A changelog bullet moves Home's visual baselines, and the bot's commit starts no CI
Home's "Last shipped" date is masked, but the mask box takes the date's width, so a new newest date ("Nov 23" to "Nov 24": 19 px; #777: 17 px) fails the Home baselines with no visual change. A PR that opens a new `## YYYY-MM-DD` heading, or adds a bullet, includes the CI-runner baseline update (`update-visual-baselines.yml --ref <branch>`, never on the Mac), then an empty commit, because the bot pushes with `GITHUB_TOKEN` and starts no workflow. Two PRs that both regenerate baselines conflict on the PNGs: take main's and regenerate again. A design PR owes its baselines too (#691, #694, #696).
PR #636 · PR #691 · PR #773 · PR #777 · docs/planning/2026-12-01-open-issues-sweep-design.md

### 2026-12-07 · lesson · Smoke's PRIVATE_KEYS matches key names, so name new public fields to miss them
`scripts/smoke.sh` flags any public JSON key containing a private word such as `note` or a `catalogue_*` name. Name new fields to miss it (`shelf_number`, `entry_note`) and check the regex before the field ships. #229's tag value `based_on` once turned smoke red; the regex now needs a trailing colon, so confirm the match is a key before suspecting a leak.
PR #773 · PR #238

### 2026-12-07 · lesson · A new public route needs analytics counting and a reserved slug
Add the path to `_EXACT_PATHS` or `_PATTERNS` in `backend/analytics.py` and the word to `RESERVED` in `item_slugs.py`, or an item's slug can shadow the route. `/shelf/<id>/<n>/` shipped without a pattern and only the full backend suite caught it; list analytics, prerender, sitemap and `render.yaml` in the plan.
PR #173 · PR #773

### 2026-12-07 · lesson · Run /security-review on the branch diff, not the checkout
The skill diffs the session's cwd against its upstream, so run from the main checkout it reviewed an empty diff while the work sat in a worktree. Dispatch an Opus subagent with `git -C <worktree> diff origin/main...HEAD` instead.
PR #657 · PR #773

### 2026-12-07 · lesson · Line up a red e2e by base commit before blaming the PR
PR CI tests the merge with main, so one intermittent test (#800) reddened #798 and #799 while main passed. Compare the same test across branches and main before debugging a diff. The admin config's `trace: 'on-first-retry'` records nothing with no retries; keep traces on failure.
PR #799 · docs/planning/2026-12-07-shelf-polish-fixes-design.md

### 2026-12-04 · lesson · Agent reports say "pushed" and "green" before they are true
#736's review fixes were reported pushed, but the branch-guard hook had blocked a chained `cd … && git push`, so CI ran old code. Subagents also reported "checks are green" for local runs while GitHub showed none (#240, #241). Push with `git -C <worktree> push origin HEAD:<branch>`, confirm with `git rev-parse origin/<branch>`, read `gh pr checks` before every merge, and tell the brief not to claim CI is green. Name each CI step in the brief too (lint, `npm run format:check`, build, ruff, pinned route counts): #372, #175 and #346 went red on steps the agent skipped.
PR #736 · PR #240 · PR #241 · PR #372

### 2026-12-04 · lesson · A phone tap target goes on every item of a row, and a regenerated baseline is read before it is trusted
#702 gave breadcrumb links `min-h-11 items-center` under 700px; the link text centred in 44px while the plain current crumb and `/` stayed at the top, so the trail stepped up at its last item. CI went green because the workflow regenerated the PNGs; only opening `phone/shelf-item-dark.png` showed it. Put the target on every `li`, and open the regenerated baselines of each touched page before the rerun.
PR #726

### 2026-12-04 · lesson · A cancelled Deploy API run after a merge train is usually superseded
`deploy.yml` uses `concurrency: deploy-api` with `cancel-in-progress: false`; GitHub keeps one pending run, so a second merge cancels the first pending run, and the later run deploys `main` with both commits. Check that the later run is green and its SHA contains the earlier merge before calling it a failure.
PR #726 · PR #730

### 2026-12-04 · decision · Public route chunks are checked for admin class modules after every build
The public item page loaded `closetClasses`, `adminDataClasses` and `adminShelfClasses` two hops away, through `PlaythroughTable`'s edit rows, which a source grep missed. `check-entry-chunk.mjs` now follows the built chunk graph from each public route chunk; shared button looks moved to `ui/button-looks.js`, and a component used on both sides splits its admin parts into their own file.
PR #724 · PR #730 · PR #732 · frontend/CLAUDE.md

### 2026-12-03 · lesson · A model asked to copy a label back copies its decoration too
The week probe asked for each date "exactly as written" beside `2026-12-04 (Friday) - …`; Flash returned the decorated form on 4 of 6 calls, and an exact match scored it 0/7. Ask for the bare value (`YYYY-MM-DD only`), pin it with a schema pattern, and keep the raw answer in the probe's report. Probe runs spend the same free quota as production.
PR #707 · docs/planning/2026-12-03-closet-week-call-spike-design.md

### 2026-12-01 · lesson · A test that budgets real seconds fails on a loaded runner
`test_the_text_retry_is_skipped_when_the_deadline_ran_out` gave the job `MIN_CALL_SECONDS + 0.3` s; on CI the setup used it up. It passed on #689 and failed on #694, an unrelated PR, because CI runs on the merge with main. Drive deadline tests with a fake clock on the module under test, and prove the test fails with the guard removed.
PR #697

### 2026-11-30 · decision · A what-if is the picker with a given weather read and no store
What-if calls `make_plan(use_model=False, read=…)` with a typed `WeatherRead` and writes nothing, so it cannot disagree with Today's picker. Cost: a `make_plan` keyword only one route uses, and the week's planned days are not counted as projected wears.
PR #564 · docs/planning/2026-11-30-closet-whatif-design.md

### 2026-11-29 · decision · The funnel is stored per plan, from one shared rules table
Today's "how the pieces were picked" counts are computed once in `make_plan` from the same ordered `RULES` table that `eligible` and `slot_pool` read, and stored in the plan body. Cost: a plan stored earlier has no funnel until re-planned, and `footnote.fit` now means the sum of the final pools.
PR #552 · PR #553 · docs/planning/2026-11-29-closet-today-feedback-funnel-design.md

### 2026-11-29 · decision · Plan state lives on the plan row, and effective() picks the day's row
Week plans add `state` (projected, pinned, worn) to `outfit_plans` plus a `closet_day_overrides` table, rather than a `week_plans` table or a re-keyed `outfit_plans` (destructive). Cost: `effective()` is the only way any code picks the day's row.
PR #660 · docs/planning/2026-11-29-closet-week-engine-design.md

### 2026-11-29 · decision · A read-only page gets its own GET; a redo re-queues in place
`POST /api/closet/week/plan` plans and stores, so the Week page reads `GET /api/closet/week?day=`, which commits nothing and labels a stale plan. A `mode: "redo"` keeps a valid plan on screen and sets its queue row to `waiting`, rather than showing rule picks while the model is out of quota. Cost: every writer of the row must agree what `waiting` means, and a page must say "waiting" over a model plan.
PR #562 · PR #563 · docs/planning/2026-11-30-closet-week-page-edit-design.md

### 2026-11-29 · lesson · A new row state must be checked against every old writer; an outage is not a strike
Adding `pinned` and `worn` left the nightly job, `GET /today` and `POST /plan` overwriting pinned rows through the old `store()` upsert; only the branch-wide review caught it. List every insert, update and delete of a table that gains a state, and say what each does per state. The queue also counted provider outages as strikes; outages now stop the run with no strike, and only an unusable answer counts.
PR #660 · PR #558 · docs/planning/2026-11-29-closet-week-engine-design.md

### 2026-11-24 · decision · Piece feedback is its own table, and a lock beats it
A turn-down is a `garment_feedback` row (kind, optional occasion, optional day), not columns on `garments` or a one-piece `outfits` row: it holds every scope and gives the Closet page its history. A lock keeps the piece, being the newer and more explicit choice; feedback never edits a tag.
PR #657 · docs/planning/2026-11-24-closet-piece-feedback-design.md

### 2026-11-20 · lesson · A layered legacy sheet loses to Tailwind's theme layer, and a design colour is not a text colour
`index.css` in `@layer legacy` still let Tailwind's `theme` layer replace `--font-sans`, `--font-mono` and `--radius`, so every page lost Inter until a cold review diffed computed styles against `main` (`tailwindSetup.test.js` now guards it). The dark accent `#f7a391` is 3.49:1 as text, so fills and edges keep it and text uses `--accent-text`, `--ok-text`, `--warn-text`. Check a "no visible change" PR by computed styles.
PR #541 · PR #542 · PR #527 · docs/planning/2026-11-20-design-system-foundation-design.md

### 2026-11-20 · decision · Places and outings: built, parked, then removed
Epic #339 shipped 12 PRs with 0 spots and 0 visits in production, was parked when the plan moved to international trips, and was removed from main (restore tag `places-outings-2026-11-20`). Kept: a new external service gets its own client name, and check where `area` and `kinds_for` are used before a story claims a new kind needs no migration.
Epic #339 · PR #443 · docs/planning/2026-11-20-places-outings-retrospective.md

### 2026-11-18 · lesson · A cap or guard must be tried on real long-tail input and shown failing
#342 capped a pasted line at 300 characters, but real map URLs run 200 to 900, and a sanitiser that dropped control characters glued words around a newline. Test limits with real-shaped input. A double-Save test using `fireEvent` passed with the guard deleted, because React flushes inside it; remove the guard and watch the test fail (#341).
Story #342 · Story #341 · docs/planning/2026-11-18-places-paste-way-design.md

### 2026-11-18 · lesson · A column drop is two releases: unmap, then drop
Deploy API runs the migration before the new code is live, so dropping a column the running code still maps makes every query on the table 500 (#453). Merge the PR that unmaps it first (and have `_diff_against_models` ignore the column), then the drop.
PR #453 · docs/planning/2026-11-18-retire-items-editions-design.md

### 2026-11-18 · lesson · A test that mixes recorded dates with the real clock fails on a date
`test_refresh_upserts_the_hours_and_records_the_run` read a forecast recorded 9 to 15 November while the job drops hours older than two days, so it went red on every PR at once on 18 November. Give the code one injectable clock, freeze it inside the recording's window, and read a red check's own assertion before blaming the branch.
PR #443 · PR #227 · docs/planning/2026-11-14-test-flakes-design.md

### 2026-11-18 · lesson · A cold read of every PR that writes data, fetches a user-supplied address or races a writer found a real bug in most
The comics book-first epic (PRs #428 to #442) had a reviewer who had not seen the author's report find a bug in seven of ten: a shim resurrecting a deleted volume, an auto-link of `#1-9999`, a 500 from an unchunked insert. #409, #413 and #415 each had one too (a planted fetch address, a lost photo, a 500 on concurrent writes). Authors wrote code before the failing test; the cure is a brief saying "see it fail, name the test". Skip the cold review for pure UI.
PRs #428 to #442 · PR #409 · PR #413 · PR #415 · docs/planning/2026-11-17-comics-book-first-design.md

### 2026-11-17 · lesson · A data-copying migration must be tested against odd values, and the rehearsal cannot
0021's backfill passed CI and `neon-rehearsal` and failed on production: `jsonb_array_length` ran on a scalar (Postgres does not order AND), and a JSON string broke `json.loads`. The rehearsal branch has no rows. For a migration reading existing JSONB, select plainly, filter in Python, and seed a scalar, a string, `null`, an object and an empty list.
PR #428

### 2026-11-17 · decision · The frontend audit gate covers shipped dependencies only, until picomatch is patched
A new picomatch ReDoS advisory (GHSA-fc5q-39xc-vjpf) lists every version as affected, and `npm audit fix` offered only a vitest downgrade. Chose `--omit=dev` in the CI step (Joey's call) over a one-advisory suppression. Cost: dev-tooling advisories no longer fail a PR. Revert to the full audit once a patched picomatch exists.
PR #428

### 2026-11-17 · decision · `strict` is off; the deploy waits for that commit's CI instead
Epic #392 merged serially under `strict` (seven PRs, 80 minutes). Dropped `strict` (Joey's call) after shipping `wait-for-ci` (#419): Deploy API waits for `backend` and `frontend` on the pushed commit. Cost: about 5 minutes before each deploy, and a red `main` blocks deploys. A required aggregate check appears late, so a guard must wait for it (#418). Restore: `required_status_checks` `strict=true`.
Epic #392 · PRs #414 #416 #418 #419 · docs/planning/2026-11-16-deploy-gate-design.md

### 2026-11-17 · lesson · A test fake must copy the server, on both sides of an API
A mocked page kept a sitting id the server had deleted, and a fixture held a row the API drops; both suites passed. Build fixtures from the backend's response shape and lifecycle (deletes, 404s, 409s), and have reviewers compare the page's calls with the real routes.
PR #443 · PR #173

### 2026-11-15 · lesson · A deploy hook for the wrong service answers 2xx, and Render skips the API for commits outside backend/
`RENDER_API_DEPLOY_HOOK_URL` held the static site's hook, so a dry run "succeeded" while the API never rebuilt (`deploy.yml` now checks the service id). Prove a deploy by the live commit changing (`GET /api/version`), smoke and `render-logs.sh`, never by the hook's status. `timeout` does not exist on this Mac, so `timeout 480 gh run watch` returns at once; poll in a `sleep` loop.
PR #256 · run 43672179895

### 2026-11-14 · decision · Deploy the API from GitHub Actions: migrate, then the deploy hook
Chose `deploy.yml` (alembic upgrade on Neon, then Render's hook at the merged SHA, then `/api/version` and smoke) over a migration in `buildCommand` (every rebuild, no gate) and over `preDeployCommand` and previews (paid-only). A failed migration stops before any new code is live; it gives up Render's auto-deploy of the API.
PR #253 · docs/planning/2026-11-14-ephemeral-ci-migrations-design.md

### 2026-11-14 · lesson · `/code-review` diffs against local `main`, which is stale
In a worktree the skill reviewed already-merged PRs. Fetch, and pass the range explicitly: `origin/main...HEAD`.
PR #250

### 2026-11-12 · decision · Admin browser tests sign in through a local-only test route
Chose `POST /api/auth/test-login`, mounted only with `E2E_TEST_LOGIN=1` and refused at config load unless `FRONTEND_URL` is localhost, over minting Starlette's cookie in Node or mocking every `/api` call. The admin suite runs against its own `joeyhaas_e2e` database, locally and in CI (`e2e-admin`, #216).
docs/planning/2026-11-12-admin-e2e-design.md

### 2026-11-12 · decision · Browser tests run on Playwright against the built site
Chose `@playwright/test` over Vitest browser mode and an ad hoc script: it exercises the built, prerendered `dist`, and one setup serves CI (smoke + axe on every PR) and design reviews (`npm run shots`).
docs/planning/2026-11-12-playwright-e2e-design.md

### 2026-11-12 · lesson · A client-side state guard cannot see a server-side claim
The server claimed a photo before the client knew, so a client-only guard almost never fired. Guard state-dependent writes on the server (lock the row, 409 on the claimed state); the client check is UX only.
PR #174 · docs/planning/2026-11-12-comic-sitting-fixes-design.md
