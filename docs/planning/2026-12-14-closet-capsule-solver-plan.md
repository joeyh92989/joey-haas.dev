---
type: plan
status: done
issue: 845
pr: 1141
epic: 814
kind: feature (pure solver)
mode: auto
---

# Closet packing: capsule solver (#845, epic #814)

Design: [`2026-12-10-closet-packing-design.md`](2026-12-10-closet-packing-design.md) (D1, D4).

## Problem

The Week engine spreads wear out. Packing wants the fewest bottoms, shoes and layers that dress
every trip day in its weather and occasion. This story is the pure solver. Routes (#846) and the
page (#847) come later.

## Scope

In:
- A new `backend/closet_trip.py`, pure, added to `PURE_MODULES` (`tests/test_physical_imports.py`).
- `backend/tests/test_closet_trip.py`.
- One `backend/CLAUDE.md` bullet.

Out:
- Routes, migration, UI. No change to `closet.py`, which other lanes edit; the solver only calls
  its public functions.

## Solution

```mermaid
flowchart TD
  I["pieces, trip days, laundry_every"] --> N["neutralise: last_worn None, wears_30 0, not in hamper; drop transient"]
  N --> D["per day: Request(day, occasion, repeat rules off), typed read, day_slots"]
  D --> P["per slot: slot_pool (relaxation), ranked as candidates ranks"]
  P --> C["greedy set cover: bottom, shoes, mid, outer"]
  P --> T["tops: one per day, or reuse after laundry_every days"]
  C --> A["per day: template over a Candidates of capsule pieces only"]
  T --> A
  A --> R["TripPlan: capsule with covered days, day outfits, gaps"]
```

API (all frozen dataclasses):
- **Input:** `TripDay(day: date, occasion: str, low: int, high: int)`.
- **`CapsuleItem(slot, piece, days: tuple[date, ...])`:** the days this piece covers, for "covers 9
  of 10 days".
- **`DayPlan(day, occasion, read: WeatherRead, outfit: Outfit | None, relaxed: dict[str, tuple[str, ...]], gaps: tuple[str, ...])`:**
  `gaps` lists the slots the day needs but cannot fill.
- **`TripPlan(capsule: tuple[CapsuleItem, ...], days: tuple[DayPlan, ...])`:** the capsule is in
  `SLOT_ORDER`, then cover order. A `gaps` property gives `(day, slot)` pairs.
- **`plan_trip(pieces: Sequence[Piece], days: Sequence[TripDay], laundry_every: int | None = None) -> TripPlan`.**

Rules:
1. **Neutral inputs (D4).** Each piece becomes `replace(p, last_worn=None, wears_30=0,
   in_hamper=False)`, and transient pieces are dropped. The request is `Request(day, occasion,
   bike=False, repeat_top_days=0, repeat_outfit_weeks=0)`, with nothing excluded and no lock.
   The read is `WeatherRead(low, high, wet=False, snow=False, forecast=False, typed=True)`. Home
   history and today's hamper cannot change a trip.
2. **The day's slots** come from `closet.day_slots`: the layers from `layer_slots`, plus the core
   slots.
3. **A pool** is `closet.slot_pool(pieces, slot, request, read)`. For the cover slots (bottom,
   shoes, mid, outer) it passes `min_pool=1`: a non-empty strict pool is used as is, and an empty
   one relaxes one step at a time only until it holds a piece (the first relax step that adds one; amended by #1143; tops keep relax-to-3).
   It is ranked exactly as `candidates` ranks: `(not is_tagged, -score(p, targets[slot], occasion,
   day, snow), name.lower(), id)`. A test pins that a pool's order equals `candidates(...).by_slot`
   for the same day, so the two cannot drift.
4. **Set cover**, for bottom, shoes, mid and outer, in that order:
   - The universe is the days whose slots include the slot and whose pool is non-empty. A day's
     pool is its strict pool, relaxed only when that is empty (#1143), so a piece cannot cover a
     day it fits only after relaxation while a strict fit exists.
   - A piece covers the days whose pool holds it.
   - Repeatedly take the piece that covers the most uncovered days. Ties go to a tagged piece
     (as `candidates` puts every tagged piece above every untagged one), then the higher summed
     score over those days, then `name.lower()`, then id (my call: "the existing candidate
     sort", made per piece, since scores differ by day).
   - A day whose pool is empty is a gap for that slot.
5. **Tops.** Days are taken in order, and each day takes:
   - with `laundry_every` None: the best-ranked top in its pool not yet packed, else the
     least-recently-used packed top in its pool (a short closet repeats rather than failing);
   - with `laundry_every = N`: the best-ranked packed top in its pool whose last use is at least
     N days earlier, else the best-ranked new top, else the least-recently-used packed top in
     its pool.
   - An empty pool is a gap.
   - A 10-day trip with N = 4 and enough tops packs 4.
6. **Assembly.** Per day, build a `closet.Candidates` whose `by_slot` holds only capsule pieces in
   that day's pool, ranked by rule 3. The top slot holds only the day's chosen top. Then call
   `closet.template(found, count=1)`. `outfit` is None only when nothing at all is wearable.
   `relaxed` is the day's relaxed steps per slot.
7. **Deterministic.** The same inputs give the same plan: no randomness, no dict-order
   dependence, no `date.today()`.

## Decisions and tradeoffs

- **No edit to `closet.py`.** Lane H edits nearby. The ranking key is restated in
  `closet_trip.py`, and a test holds it to `candidates`.
- **The set-cover tie-break** is by summed score; the design says "existing candidate sort",
  which is per day.
- **A top shortage repeats a top** instead of failing. The design's gap is for a slot with no
  piece at all.
- **Accessory is not packed.** `day_slots` never asks for it.

## Sources

- `backend/closet.py`: `Request`, `WeatherRead`, `day_slots`, `slot_pool`, `candidates` (the
  sort), `score`, `targets`, `is_tagged`, `template`, `Candidates`.
- `tests/test_physical_imports.py` (`PURE_MODULES`).
- The design's D1 and D4.

## Second opinion

Gemini plan gate: **skipped (quota)**, until about 01:36Z.

## Smoke check

None: there is no route.

## Tasks

### Task 1: `closet_trip.py` and tests

Files: `backend/closet_trip.py` (new), `backend/tests/test_closet_trip.py` (new),
`backend/tests/test_physical_imports.py` (add `closet_trip` to the set and to `TOP_LEVEL` the way
`closet` is), `backend/CLAUDE.md` (one Closet bullet).

Tests use synthetic `Piece`s only. Acceptance:
- **Coverage:** a 5-day office trip with two bottoms that each fit every day packs one bottom,
  and every day's outfit uses it. Each `CapsuleItem.days` is right.
- **Set cover:** a case where piece A covers days 1-3 and B covers 3-5 and C covers 1-5 packs C
  alone. A tie is decided by score, then name.
- **Determinism:** the same inputs, shuffled piece order, give an equal plan.
- **Laundry:**
  - 10 days with `laundry_every=4` packs 4 tops, and day 5 reuses day 1's top.
  - With None, 10 tops are packed when 10 fit.
  - With 3 tops and None, the tops repeat and there is no gap.
- **Layer days:** a cold day (low under 35) gets outer and mid in the capsule, and a warm day
  (62+) gets neither. A mixed trip packs one outer covering only the cold days.
- **Gap:** a day whose occasion no shoes fit, even after relaxation, is a named gap
  (`(day, "shoes")`), and the other days still plan.
- **Home history ignored:**
  - a piece with `last_worn` yesterday and high `wears_30` is chosen the same as without;
  - an `in_hamper` piece is packable;
  - a transient piece is never packed.
- **Rank parity:** for a day, the rule-3 order of a pool equals `candidates(...).by_slot[slot]`
  piece order, up to `CANDIDATES_PER_SLOT`.
- **Purity:** `test_physical_imports` passes with the module listed.
- **Gates:** ruff format and check, pyright 0, the new tests, test_physical_imports, and the
  closet tests.

## Amendment (#1143)

Rules 3 and 4 (and the design's D1) first took pools relaxed to `MIN_POOL` (3), which let a piece
that fits a day only after relaxation win the cover over one that fits it strictly. The cover slots
now use strict pools and relax only an empty one, only until it holds a piece (the first relax step that adds one; `slot_pool(min_pool=1)`).
Tops, `candidates`, `slot_fallback` and the Swap sheet keep relax-to-3. Plan:
[`2026-12-14-capsule-strict-pools-design.md`](2026-12-14-capsule-strict-pools-design.md).

## Ship notes

No migration and no route. The solver is pure, so this can merge alone.
