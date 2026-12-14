---
type: plan
status: done
kind: UI / feature (public, client-only)
mode: auto
---

# Daily game: practice archive (#864, epic #822)

Design: [`2026-12-10-shelf-playful-design.md`](2026-12-10-shelf-playful-design.md) D4.

## Problem

A missed Daily cannot be played. Visitors who find the game mid-week have nothing to do
with the days before.

## Scope

In: `/daily?day=YYYY-MM-DD` plays a past day as practice (back to `DAILY_EPOCH`), a
separate `daily:archive:v1` store, a "practice" label, a way in from today's page, tests,
changelog.

Out: Higher/Lower (#865, deferred), any change to `daily:v1`, the streak or share text of
today's game, any API call, any new route or prerender entry (it is the same `/daily`).

## Decisions

- **D4 (binding):** a past day never calls `recordOutcome` (or `recordGuess`) on `daily:v1`;
  the streak is untouched. Past answers come from `picksThrough` over today's pool, so they
  can differ from the original day's if the pool changed.
- **Validation (my call):** `day` must be an ISO date with `DAILY_EPOCH <= day < today`
  (Denver day, from `lib/daily.js`). Today's date, a future date or garbage → the normal
  game (today), no error page. `?day=` equal to today is the normal game.
- **Storage (my call):** new pure functions beside `dailyStorage.js`
  (`readArchive`/`writeArchive`/`archiveRecord`/`recordArchiveGuess`/`recordArchiveOutcome`
  under `ARCHIVE_KEY = 'daily:archive:v1'`), surviving a throwing `localStorage` the same
  way. Each day's record stores the guesses, the outcome, and once played the answer's
  item id as shown (`answer_id`), so a later pool change cannot change what that day said.
  If a recorded `answer_id` is no longer in the pool, show the board as recorded and the
  answer line from the stored id when it resolves, else omit the reveal title.
- **Label (my call):** kicker reads "Practice · <date>" and a line under the lede:
  "Practice puzzle for this date. It doesn't count toward your streak." The share button is
  hidden in practice (share text is about today's number).
- **Way in (my call):** under today's finished board and stats, a small "Play a past day"
  link list: the last 7 days before today (newest first), each "<date> · played/unplayed"
  from the archive, plus a native `<input type="date">` with `min=DAILY_EPOCH`,
  `max=yesterday` and a Go button for older days. Practice pages link back "Back to
  today's game". Copy lives in the Daily's existing copy module.
- **Analytics:** `/daily?day=…` counts as `/daily` (check `analytics.py` strips the query;
  add nothing if it already does).

## Tasks

1. Pure helpers: `isPracticeDay(iso, today)` / `practiceDays(today, n)` in `lib/daily.js`
   with tests (epoch bound, today, future, garbage).
2. Archive storage with tests, including one proving `daily:v1` is byte-identical after a
   full practice game (won and lost).
3. `Daily.jsx`: read `?day=` via react-router's `useSearchParams`; choose the pick, the
   store and the label; hide share in practice; the "Play a past day" block; tests in
   `Daily.test.jsx` (practice game records only to the archive, streak unchanged, invalid
   day falls back to today, the archive's answer id is kept).
4. Changelog bullet (Daily game: play past days as practice, link to `/daily`).
5. `npm run lint`, vitest, `VITE_DAILY_SALT=local npm run build`. The `/daily` visual
   baseline may change (the past-days block): regenerate with the update-visual-baselines
   workflow and say so; the reviewer will look at the PNGs.

## Ship notes

No migration, no backend change, no smoke change.
