---
type: plan
status: done
pr: 1327
issue: 1316
epic: 1289
kind: bug
mode: auto
---

# Closet: the weather sentence says "layer" only when the rules add one (#1316)

Second opinion: not run (low-risk)

## Cause

`read_sentence` in `backend/closet/domain.py` adds "layer for a N° swing" from a 15° swing. `layer_slots`
asks for a layer for the swing only from `SWING_LAYER` (20°) once the morning is too warm for `LAYER_RULES`.
A mild day with a 15 to 19° swing is told to layer and gets no layer.

## Ruling

The clause stays as worded, and is added only when `layer_slots(read, bike)` is not empty, for the same bike
setting. Otherwise it is left out. No change to which outfits or layers are picked, or to other wording.

## Task (one implementer, test-first)

Files: `backend/closet/domain.py`, `backend/tests/test_closet_sandbox.py` or `test_closet.py`,
`frontend/src/content/closet-sandbox.json` (regenerated with `scripts/record_closet_sandbox.py`).

- Test over every sandbox combination: no sentence says "layer" when the day needs no layer; a day that needs
  one with a 15° swing or more keeps today's wording. See it fail first.
- Fix `read_sentence`, regenerate the file.

Stacked on #1314, which holds the generated file; merges before #1325.
