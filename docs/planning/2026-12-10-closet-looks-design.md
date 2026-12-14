---
type: design
status: planned
kind: feature (backend + admin UI + ranking prompt), additive migration
mode: gated
---

# Closet saved looks and outfit history (epic #808, spike #809)

Decisions from spike #809. Line numbers are from `main` at `ef17ed80`. The repo is public,
so no real garment names appear here, in tests or in fixtures.

## Problem

Closet only learns what the owner does not want (Not this, per-piece feedback). An outfit
that worked is forgotten. `POST /wore` (`closet_today_routes.py:2925`) always writes
today, so a missed morning cannot be logged and wear counts drift. There is no undo.

## What exists (facts the decisions rest on)

- History is `outfits` + `outfit_garments` + `wears` (`models.py:1120-1176`); one wear
  per garment per day (`ux_wears_garment_day`). `last_worn` and `wears_30` are derived on
  read (`load_pieces`), never stored.
- `_record_wore` replaces the day's earlier outfit and marks the day's plan row `worn`.
  Wore is not a `follow_on` trigger.
- Backfilled wears would feed `recent_keys` (`repeat_outfit_weeks`), `worn_recently`
  (`repeat_top_days`), the Week's `worn_history` and Review's counts. Look-back is capped
  at 28 days (`WEEK_LOOKBACK_MAX`).
- No route sets a whole outfit on a day: only per-slot swap, pin and re-plan.
- `closet_rank.build_prompt` (`closet_rank.py:223-292`) has no positive examples. Its
  fixed instructions are about 230 tokens and each candidate line 30-40, so a shortlist is
  1.5-2.5k tokens (estimates from the format, not a tokenizer).
- Closet's admin strip already has six segments (Today, Week, Closet, Add, Review,
  Profile); Shelf has a "More" sheet precedent (`adminAreas.js:59-72`).

## Decisions

### D1. Saved looks are their own tables, not `outfits` rows

`looks` (id, name, occasion nullable, bike bool, note, created_at, last_applied_on) and
`look_garments` (look_id, slot, garment_id; PK look+slot; garment FK cascade). Additive
migration. Reusing `outfits` would make a saved look count as a wear in repeat rules,
`recent_keys` and the cull.

A look whose piece is packed, listed or gone stays saved and shows that piece greyed with
its status; it cannot be applied until the piece is back (422 naming the slot). A hard
garment delete removes that slot from the look.

### D2. Applying a look is one new route modelled on swap

`POST /api/closet/plans/{day}/look {look_id}`: builds every tile with `_tile`, sets the row
`pinned`, runs `follow_on`. Same refusals as swap: 404 with no row, 409 when worn or the
planner is busy, 422 for an inactive or turned-down piece. "Wear it today" is apply +
the existing Wore this.

### D3. Backfill: `POST /wore` takes an optional `day`, past 14 days only

- `day` defaults to today; future days are refused; older than 14 days is refused
  (the week look-back; older wears barely move repeat rules and are not worth an editor).
- Same replace semantics as today: a second Wore for a day replaces the first.
- After a backfill or edit, `follow_on` runs from `day + 1` so later projected days that
  now repeat move; pinned days are left alone, as today.
- New `DELETE /api/closet/wore/{day}`: removes that day's worn outfit and its wears and
  puts the plan row back to `projected`. This is the missing undo.

### D4. Ranking: at most 3 saved looks, by name, behind a measured cap

`build_prompt` gains a `looks` line ("Outfits the owner liked: …") with up to 3 looks
matching the occasion, most recently applied first, active pieces only, written by garment
name, not shortlist index (a look may use pieces outside the shortlist). Estimate: 40-60
tokens a look. Story 5 measures the real prompt size before and after on a recorded
request and confirms the cap; it adds no model call.

### D5. Nav: History and Looks go behind a "More" sheet

Today, Week, Closet, Add and Review stay in the strip; More opens a sheet with Profile,
History and Looks, following Shelf's precedent. My call; overridable. `adminAreas.test.js`
pins Closet's current page and needs updating.

## Stories (sub-issues of #808, in build order)

1. **Closet looks: backfill and undo a past wear** — `day` on `POST /wore`, 14-day horizon,
   `follow_on` after, `DELETE /wore/{day}`. Tests for repeat rules after a backfill and the
   plan row's state after undo.
2. **Closet looks: History page and the Closet More sheet** — `GET /api/closet/history`
   (worn days, newest first, paged), a History page with an "Add a missed day" and an Edit
   per day using SwapSheet-style pickers, the More sheet. Changelog entry. Waits on 1.
3. **Closet looks: saved looks tables and routes** — migration, CRUD routes, apply route
   (D2). Waits on nothing; can run beside 1.
4. **Closet looks: save and apply looks in the admin** — "Save this look" on Today and Week
   days, a Looks page (list, rename, delete, apply to Today or a chosen day). Changelog
   entry. Waits on 2 and 3.
5. **Closet looks: saved looks in the ranking prompt** — measure, cap at 3, prompt line,
   tests that inactive pieces and other occasions are left out. Waits on 3.

## Ship notes

One additive migration (story 3). Closet epics #806 and #810 also add migrations; take
the next free number at build time.

## Smoke check

None: admin-only routes.
