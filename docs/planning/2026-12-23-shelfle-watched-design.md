---
type: design
status: planned
issue: 1293
epic: 1288
kind: spike, then feature (deferred)
mode: gated
---

# Shelfle Watched mode (epic #1288, spike #1293)

A second Shelfle on `/daily`, played with films from the public Watched diary. **Deferred:** this doc records a
no-go for now and plans the stories so they are ready when the pool is.

## Findings

- **No-go today.** The public diary has 0 films (2026-12-23) and the game needs 30 (`MIN_POOL`). With 30 films and
  a 7-day no-repeat window, an answer can come back after 8 days.
- The diary publishes title, year, poster, rating and date. It has no id, genre, runtime or director.
- Nothing stores those facts for a watched title yet: `WatchTitle.snapshot` is never written (#1283). The TMDB
  detail parser already reads genres, runtime and director, but not country.
- The game's filter, grading columns, storage keys and share text are fixed to games
  (`frontend/src/lib/daily.js`, `dailyStorage.js`, `dailyArchive.js`). The daily pick and streak logic take their inputs
  as arguments and can be reused.
- The games pool fails the site build when it drops under 30. A film pool must not: films can be made private.
- Films are logged by hand only, so the pool grows at the pace films are logged.

## Decisions

| # | Decision | Who |
|---|---|---|
| D1 | Start when 30 different public films have all four facts, and #1277 and #1283 are fixed. Rewatches do not count twice | Epic, made exact |
| D2 | A permanent Games / Films switch on `/daily`, not a weekend round. It shows only when the pool has 30 films | My call |
| D3 | Four columns: Year, Genre, Runtime, Director. Year is close within 5 years, genre as in games. Runtime has four bands (up to 95, 120, 150 minutes, and longer), close when next to each other. Director matches on the same set and is close when one is shared | My call |
| D4 | The public id is `WatchTitle.id`, already a random UUID, so no migration is needed. Neither the TMDB id nor the item id is published | My call |
| D5 | Separate storage: `daily:films:v1` and `daily:films:archive:v1`. The games keys are not touched | My call |
| D6 | Under 30 films the mode hides itself and the build passes | My call |
| D7 | The pool is a nightly file, so a film made private can stay in the game for about a day. This is an exception to the cross-media plan's D3, which covers `/now` and the year page | Recommended to Joey and taken from his go-ahead on 2026-12-23. Confirm when story 2 is picked up |
| D8 | Films has its own first day, set when the mode ships, and its own pick order. Links and share text carry the mode | My call |

## Stories

Filed as sub-issues of #1288, all `deferred`, in this order.

### 1. Shelfle Watched: store film facts

Waits on #1283.

- [ ] Each watched film keeps genres, runtime and a list of directors. They come from a linked item or the streaming
      pool when those have them, else from TMDB.
- [ ] TMDB is asked outside any open database transaction, and logging a watch still works when TMDB fails or has no token.
- [ ] Films already logged are filled in by one run that can be repeated safely.
- [ ] A runtime of 0 counts as missing. A film with a missing fact is left out of the pool, and admin shows how many are.

### 2. Shelfle Watched: publish the film pool

Waits on #1277 and story 1. Confirm D7 with Joey first.

- [ ] A public route returns each different film in the public diary once, in a fixed order, with id, title, year,
      poster, genres, runtime and directors.
- [ ] A test shows that a private film, a stopped film and a film linked to a private item never appear, and that a
      rewatched film appears once.
- [ ] `smoke.sh` has its own list of forbidden keys for this route and its file: `item_id`, `title_id`, `tmdb_id`,
      `rating`, `watched_on`, `where_watched`, `minutes_in`, `seen_before` and `note`.
- [ ] The build saves it as a snapshot file, and the nightly comparison covers it without redeploying when nothing changed.
- [ ] An ADR records the one-day exception for private titles.

Risk: high (what a public route returns), so the Gemini final review runs.

### 3. Shelfle Watched: let the game take a mode

- [ ] Pool filter, columns, first day, storage keys, guess subtitles, result facts, links, share text and copy come
      from a mode, with games as the default.
- [ ] Every existing daily test passes unchanged, and past games answers, streaks and share grids are identical.
- [ ] A made-up second mode in the unit tests exercises every part, so no export is unused.
- [ ] A test loads a stored games streak and archive written before the change and shows both survive.

### 4. Shelfle Watched: play with films

Waits on stories 2 and 3, and on a pool of 30 films.

- [ ] A mockup is agreed first (`sdlc-design`).
- [ ] `/daily` has a Games / Films switch, shown only when the film pool has 30 films. The build passes either way.
- [ ] The four columns grade as in D3, tested on the real pool. Long genres and names are shortened, with no sideways
      scroll at 320 px.
- [ ] Past days start at the films mode's first day. Practice links, "Back to today's game" and share links stay in films.
- [ ] Each mode has its own streak, archive and share text. Playing one never changes the other.
- [ ] A finished day keeps its answer's id, today included. If that film has left the pool, the day shows as finished
      with no answer, and is never graded against another film.
- [ ] Answers are plain text or link to `/shelf/watched`, since a film has no item page.
- [ ] If the pool drops under 30 the switch hides, and saved film streaks are kept.
- [ ] Copy goes through `sdlc-writing`. The TMDB credit shows. A changelog entry is added.

## Ship notes

No migration. Nothing here is scheduled.

## Sources

- `frontend/src/lib/daily.js`, `dailyStorage.js`, `dailyArchive.js`, `frontend/scripts/prerender-lib.mjs`
- `backend/public/watched.py`, `backend/watch_log.py`, `backend/sources/tmdb.py`
- `docs/planning/2026-11-08-daily-puzzle-design.md`

## Second opinion

Epic gate, `gemini-4-carbon-medium`, conversation `87a26215-350d-4885-958d-a5f0cb347d40`, 2026-12-23, one call with the
cross-media plan. Verdict: fix first. All ten findings accepted, #1 in part.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | A film snapshot contradicts the cross-media privacy decision | Critical | In part: kept as a named exception (D7), with an ADR and a confirmation before building |
| 2 | No poster, and answer links would lead nowhere | Critical | Accepted |
| 3 | Today's finished game does not store its answer | Critical | Accepted |
| 4 | A new public id is not needed | Important | Accepted: no migration |
| 5 | TMDB calls must stay outside transactions and never block logging | Important | Accepted |
| 6 | Rewatches would inflate the count | Important | Accepted: D1 |
| 7 | Co-directors, runtime 0, undefined bands, long genres | Important | Accepted: D3 |
| 8 | No first day, and links drop back to games | Important | Accepted: D8 |
| 9 | Smoke keys and ordering | Important | Accepted |
| 10 | Unused exports would fail CI | Minor | Accepted |
