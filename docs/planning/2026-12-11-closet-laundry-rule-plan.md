---
type: plan
status: done
kind: feature (backend rule), additive migration
mode: auto
---

# Closet laundry: hamper columns and the laundry rule (#829)

Story 1 of epic #806. Design and decisions D1-D4:
[`2026-12-10-closet-laundry-design.md`](2026-12-10-closet-laundry-design.md). Line numbers
there are from `ef17ed80`; re-find symbols by name.

## Scope

**In:** migration, `Garment` columns, `load_pieces`, the `laundry` rule row, the footnote's
`skipped` count, the rule label in `adminCopy.js`, `read_row`'s `stale: "laundry"`, Today's
own unpin note. **Out:** routes and UI (#830, #831), thresholds (#832).

## Decisions (my call, auto mode)

- Migration `0038_garment_laundry.py` (or the next free number at commit time if another
  closet PR lands first): `garments.in_hamper_since timestamptz NULL`,
  `garments.last_washed_on date NULL`. Additive; downgrade drops both columns.
- `Piece` gains `in_hamper: bool` set in `load_pieces` from `in_hamper_since is not None`
  (story 4 will widen it to the derived threshold, so keep the derivation in one place).
- The Today unpin note constant: `LAUNDRY_UNPINNED_NOTE = "Unpinned: a piece is in the wash"`.

## Tasks

1. **Migration + model** — `backend/migrations/versions/0038_garment_laundry.py`,
   `backend/models.py` (`Garment`). Tests: the 0038 block in `tests/test_migrations.py`
   (upgrade, downgrade, upgrade; mirror the 0037 block), and `tests/test_schema_check.py`
   still green (CI failed twice on a forgotten head pin: run it).
2. **Rule** — `backend/closet.py`: `Piece.in_hamper`, a `laundry` row in `RULES` right after
   `turned_down`, added to the never-relaxed set in `_relax`; the footnote `skipped` sum
   counts hamper pieces. `frontend/src/content/adminCopy.js` gains the `laundry` label next
   to `turned_down` (e.g. `'not in the wash'`, matching that map's phrasing), plus
   `FunnelTable.test.jsx` / `funnelFixture.js` if the label map is asserted. Tests (backend
   `tests/test_closet*.py` that cover RULES/funnel): a hamper piece is in no pool, the
   funnel shows the stage with its count, `_relax` never lifts it, the footnote counts it.
3. **Stale + unpin** — `backend/closet_today_routes.py`: `load_pieces` reads the column;
   `read_row` reports `stale: "laundry"` when a stored row names a hamper piece (after the
   existing `inactive` check, worn rows never stale); `GET /today` unpins a pinned row with
   a hamper piece using `LAUNDRY_UNPINNED_NOTE` (not `UNPINNED_NOTE`); projected rows
   re-plan as any stale row. Schemas in `closet_schemas.py` if `stale` is a Literal. Wore
   this still accepts a hamper piece (D4): a test proves it. Tests: projected vs pinned
   stale handling on `/today`, Week leaves a pinned row pinned with the stale label.
4. **Preflight** — backend tests for every file the diff touches plus
   `test_migrations.py`, `test_schema_check.py`; ruff; `cd frontend && npm test -- adminCopy FunnelTable`
   and lint.

## Ship notes

One additive migration, applied by the Deploy API workflow on merge; `neon-rehearsal` runs
on the PR. No data rewritten. No changelog entry (no visible change until #831). Admin
only: smoke unchanged.

## Smoke check

None.
