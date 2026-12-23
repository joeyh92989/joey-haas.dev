---
type: plan
status: done
pr: 1314
issue: 1298
epic: 1289
kind: feature (generated static data from pure rules)
mode: auto
---

# Closet sandbox: answers file from the real rules (#1298)

Story 1 of `2026-12-23-closet-sandbox-design.md`. The acceptance criteria are on #1298.

## Goal

`frontend/src/content/closet-sandbox.json`, generated from an invented wardrobe by the real
`closet/domain.py` rules, with a test that fails when it goes stale. No behaviour change to Today, Week or
trips: the existing closet tests pass unmodified.

## Task 1: domain

Files: `backend/closet/domain.py`, `backend/tests/test_closet_sandbox_rules.py` (new). Test first.

- `target_sources(read, bike) -> dict[str, float]`: the temperature each slot's target is read from, keys in
  `SLOT_ORDER`. `targets` becomes `warmth_for` over it.
- `failed_rules(pieces, request, read, found: Candidates) -> dict[str, dict[str, str]]`: for each slot in
  `found.slots` not filled by `found.fixed`, piece id to the key of the first `RULES` row it fails. Lifted
  steps are `RELAX_STEPS` up to and including the last one in `found.relaxed[slot]`, none when the slot has
  no entry. A later step that was tried and added nothing does not count. A test builds a case where counting
  it would name a different rule.
- Name the numbers the file quotes, with no change in behaviour: `WARMTH_BANDS`, `COLDEST_WARMTH`,
  `UNDER_COAT_DEGREES`, `GRAPHIC_OCCASION`, and `formality_band(occasion, widen=0) -> tuple[int, int]`, used
  by `fits_occasion` and `funnel`.

## Task 2: wardrobe, generator, file, tests

Files: `backend/closet/sandbox.py` (new, pure), `backend/scripts/record_closet_sandbox.py` (new, a thin
writer), `backend/tests/test_closet_sandbox.py` (new), `backend/tests/test_physical_imports.py`,
`frontend/src/content/closet-sandbox.json` (generated), `frontend/.prettierignore`.

- `sandbox.py`: `WARDROBE` (19 invented pieces), `DAY` (fixed, D8), `TEMPS` (0 to 100 by 5), `build() -> dict`,
  `render(doc) -> str` (compact, `ensure_ascii=False`, trailing newline).
- File shape. Pieces and rules are indexes; slot blocks are shared between answers.

```text
rules        [rule key, ...]                       RULES order
pieces       [{id, name, category, subtype, color_name, primary_hex, warmth, formality, graphic}]
constants    {linen_min_low, bike_chill, under_coat, layer_below: [[deg, [slot]]], swing_layer,
              warmth_bands: [[deg, warmth]], coldest_warmth, min_pool, graphic_penalty,
              graphic_occasion, occasion_formality: {occasion: [low, high, target]}}
inputs       {temps: [...], occasions: [...], bike: [false, true]}
grid         grid[occasion][bike][low][high] -> answer index, null when high < low
days         days[bike][low][high] -> {sentence, read_from: {slot: degrees}} | null
answers      [{outfits: [[piece]], slots: {slot: block index}}]      needed slots only
blocks       [{target, formality: [low, high], formality_target, loosened: [step],
               ranked: [[piece, score]], out: [[piece, rule]], still_out: [[piece, rule]],
               let_in: [[piece, rule]]}]
```

- `still_out`: pieces in `out` that would still fail, with a different first rule, with every step in
  `RELAX_STEPS` lifted (`failed_rules` with all of them recorded). `out` itself is unchanged.
- `let_in`: ranked pieces that are in only because a step was loosened, one row for each rule the piece fails
  with nothing loosened. It is read from `RULES`, so the page needs no copy of a rule.
- `formality` is widened whenever the slot recorded any step, even when `loosened` lacks "formality". The page
  detects widening by comparing it with `constants.occasion_formality`.
- Tests: regenerate and compare (message names the command); `failed_rules` clears exactly the ranked pieces
  on every combination, with at least one 2-piece slot seen; a top outfit everywhere; no needed slot empty;
  every piece in a top outfit somewhere; under 200 KB raw and 20 KB gzipped; only the listed keys; every
  piece has no seasons, no wear history, not in the laundry; the script writes what `render` returns.
- `closet.sandbox` joins both lists in `test_physical_imports.py`.

## Task 3: docs

Files: `backend/scripts/README.md`, `backend/closet/README.md`, `backend/CLAUDE.md`. What the file is, the
command, and when to rerun it (any change to a closet rule or to the wardrobe).

## Differences from the design

- `read_from` is stored per weather combination in `days`, beside the sentence, not in each answer. It does
  not depend on the occasion, and inside an answer it would make all 2,772 answers distinct (about 1.6 MB
  against the 200 KB limit).
- Slot blocks are deduplicated. Inline they measured 241 KB; shared, about 121 KB (estimate from the spike).

## Verification

Targeted `pytest` (closet tests, the new ones, `test_physical_imports.py`), `ruff format --check .`,
`ruff check .`, `pyright`, `npm run format:check`, `npm run knip`, `python3 scripts/docs-index.py check`.

## Second opinion

Second opinion: not run (low-risk). The design had its gate.
