"""The public closet sandbox: an invented wardrobe and every answer the real
picker gives for it, as data (`build`) and as the file's text (`render`).

Pure (tests/test_physical_imports.py holds it to that) and deterministic.
Every rule and number comes from `closet/domain.py`; this module only asks it
and records the answers, so the page needs no copy of a rule. The file is
frontend/src/content/closet-sandbox.json, written by
scripts/record_closet_sandbox.py and held current by
tests/test_closet_sandbox.py.

Pieces and rules are indexes into `pieces` and `rules`; slot blocks and
answers are stored once each and shared:

- `grid[occasion][bike][low][high]` is an index into `answers`, and
  `days[bike][low][high]` holds the weather sentence and the temperature each
  needed slot is read from; both are null when high < low.
- `answers[i]` is `{outfits, slots: {slot: block index}}`, needed slots only.
- `blocks[i]` is one slot's `ranked` pieces with scores and `out`, the first
  rule each other piece fails. `still_out` lists the pieces in `out` that would
  still fail, with a different first rule, with every `RELAX_STEPS` step
  lifted. `let_in` lists the ranked pieces that are in only because a step was
  loosened, one row for each rule the piece fails with nothing loosened.
- The page detects a widened formality range by comparing a block's `formality`
  with `constants.occasion_formality`, not by looking in `loosened`: the
  formality step can widen the range and add nothing while a later step does.
"""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import date
from typing import Any

from closet import domain as d


def _piece(
    id: str,
    category: str,
    name: str,
    subtype: str,
    color_name: str,
    primary_hex: str,
    warmth: int,
    formality: int,
    material: str | None = None,
    graphic: bool | None = None,
) -> d.Piece:
    return d.Piece(
        id=id,
        name=name,
        category=category,
        subtype=subtype,
        color_name=color_name,
        primary_hex=primary_hex,
        warmth=warmth,
        formality=formality,
        material=material,
        graphic=graphic,
    )


# Invented pieces only: the repo is public. No seasons, wear history or
# laundry stamp, so the date never changes an answer.
WARDROBE: tuple[d.Piece, ...] = (
    _piece("parka", "outer", "Down parka", "parka", "navy", "#26344f", 5, 2),
    _piece(
        "overcoat", "outer", "Wool overcoat", "overcoat", "charcoal", "#45474c", 5, 4
    ),
    _piece("field-jacket", "outer", "Field jacket", "jacket", "olive", "#6b7048", 4, 2),
    _piece("cardigan", "mid", "Chunky cardigan", "cardigan", "oat", "#d3c3a3", 4, 3),
    _piece("fleece", "mid", "Zip fleece", "fleece", "rust", "#a9512f", 4, 2),
    _piece("blazer", "mid", "Soft blazer", "blazer", "navy", "#2d3b5a", 3, 4),
    _piece("tee", "top", "Plain tee", "t-shirt", "white", "#eeece6", 1, 2),
    _piece(
        "graphic-tee",
        "top",
        "Comet tee",
        "t-shirt",
        "black",
        "#26262a",
        2,
        1,
        graphic=True,
    ),
    _piece(
        "linen",
        "top",
        "Linen shirt",
        "linen shirt",
        "sky",
        "#a9c4d9",
        1,
        3,
        material="linen",
    ),
    _piece(
        "oxford", "top", "Oxford shirt", "button-down", "pale blue", "#c3d3e6", 3, 3
    ),
    _piece("flannel", "top", "Flannel shirt", "flannel", "forest", "#3d5a45", 4, 2),
    _piece(
        "turtleneck", "top", "Merino turtleneck", "sweater", "burgundy", "#6d2635", 4, 4
    ),
    _piece("shorts", "bottom", "Canvas shorts", "shorts", "sand", "#cdb68c", 1, 2),
    _piece("jeans", "bottom", "Straight jeans", "jeans", "indigo", "#3b4a6b", 3, 2),
    _piece("chinos", "bottom", "Tapered chinos", "chinos", "khaki", "#b09a6d", 3, 3),
    _piece(
        "trousers",
        "bottom",
        "Wide wool trousers",
        "wide trousers",
        "grey",
        "#7d7f83",
        4,
        4,
    ),
    _piece(
        "sneakers", "shoes", "Canvas sneakers", "sneakers", "white", "#e9e7e0", 2, 2
    ),
    _piece("boots", "shoes", "Leather boots", "boots", "brown", "#6a4329", 4, 3),
    _piece("loafers", "shoes", "Penny loafers", "loafers", "oxblood", "#5b2329", 3, 4),
)

# The request's day is fixed: with no seasons and no wears, any day would do,
# and a moving one would change the file.
DAY = date(2026, 4, 15)
TEMPS = tuple(range(0, 101, 5))  # the page's steps, °F
BIKE = (False, True)

_PIECE_KEYS = (
    "id",
    "name",
    "category",
    "subtype",
    "color_name",
    "primary_hex",
    "warmth",
    "formality",
    "graphic",
)


def _number(value: float) -> int | float:
    """A whole number as an int, so the file reads 40 and not 40.0."""
    return int(value) if value == int(value) else value


def _read(low: int, high: int) -> d.WeatherRead:
    """Temperatures the visitor set: typed, dry, no hours behind them."""
    return d.WeatherRead(low, high, wet=False, snow=False, forecast=False, typed=True)


class _Shared:
    """Items kept once each by content, numbered in first-seen order."""

    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []
        self._index: dict[str, int] = {}

    def add(self, item: dict[str, Any]) -> int:
        key = json.dumps(item, sort_keys=True)
        if key not in self._index:
            self._index[key] = len(self.items)
            self.items.append(item)
        return self._index[key]


def _constants() -> dict[str, Any]:
    """The numbers the page quotes when it explains a pick."""
    return {
        "linen_min_low": d.LINEN_MIN_LOW_F,
        "bike_chill": d.BIKE_CHILL,
        "under_coat": d.UNDER_COAT_DEGREES,
        "layer_below": [[deg, list(slots)] for deg, slots in d.LAYER_RULES],
        "swing_layer": d.SWING_LAYER,
        "warmth_bands": [list(band) for band in d.WARMTH_BANDS],
        "coldest_warmth": d.COLDEST_WARMTH,
        "min_pool": d.MIN_POOL,
        "graphic_penalty": _number(d.WEIGHTS["graphic"]),
        "graphic_occasion": d.GRAPHIC_OCCASION,
        "occasion_formality": {
            occasion: list(d.OCCASION_FORMALITY[occasion]) for occasion in d.OCCASIONS
        },
    }


def _block(
    slot: str,
    request: d.Request,
    read: d.WeatherRead,
    found: d.Candidates,
    failed: dict[str, str],
    unloosenable: dict[str, str],
    pieces: dict[str, int],
    rules: dict[str, int],
) -> dict[str, Any]:
    """One needed slot of one answer. `failed` is what the picker's pool left
    out, `unloosenable` what would be left out with every step lifted."""
    loosened = found.relaxed.get(slot, ())
    # "formality" is the first of `RELAX_STEPS`, so any recorded step means
    # the band was widened.
    widen = 1 if loosened else 0
    strict_rules = [
        (key, passes)
        for key, applies, passes in d.RULES
        if applies(slot, request, read, False)
    ]
    return {
        "target": found.targets[slot],
        "formality": list(d.formality_band(request.occasion, widen)),
        "formality_target": d.OCCASION_FORMALITY[request.occasion][2],
        "loosened": list(loosened),
        "ranked": [[pieces[s.piece.id], s.score] for s in found.by_slot[slot]],
        "out": [[pieces[p], rules[rule]] for p, rule in failed.items()],
        "still_out": [
            [pieces[p], rules[rule]]
            for p, rule in unloosenable.items()
            if p in failed and failed[p] != rule
        ],
        "let_in": [
            [pieces[s.piece.id], rules[key]]
            for s in found.by_slot[slot]
            for key, passes in strict_rules
            if not passes(s.piece, request, read, frozenset(), frozenset())
        ],
    }


def build() -> dict[str, Any]:
    """Every combination of the page's inputs, run through the real picker."""
    rules = {key: n for n, (key, _, _) in enumerate(d.RULES)}
    pieces = {piece.id: n for n, piece in enumerate(WARDROBE)}
    answers, blocks = _Shared(), _Shared()

    def answer(occasion: str, bike: bool, read: d.WeatherRead) -> int:
        request = d.Request(DAY, occasion, bike=bike)
        found = d.candidates(WARDROBE, request, read)
        failed = d.failed_rules(WARDROBE, request, read, found)
        every_step = dict.fromkeys(found.slots, d.RELAX_STEPS)
        unloosenable = d.failed_rules(
            WARDROBE, request, read, replace(found, relaxed=every_step)
        )
        return answers.add(
            {
                "outfits": [
                    [pieces[piece.id] for _, piece in outfit.pieces]
                    for outfit in d.template(found)
                ],
                "slots": {
                    slot: blocks.add(
                        _block(
                            slot,
                            request,
                            read,
                            found,
                            failed[slot],
                            unloosenable[slot],
                            pieces,
                            rules,
                        )
                    )
                    for slot in found.slots
                },
            }
        )

    def day(bike: bool, read: d.WeatherRead) -> dict[str, Any]:
        """What does not depend on the occasion."""
        sources = d.target_sources(read, bike)
        slots, _ = d.day_slots(d.Request(DAY, d.OCCASIONS[0], bike=bike), read, ())
        return {
            "sentence": d.read_sentence(read, bike),
            "read_from": {slot: _number(sources[slot]) for slot in slots},
        }

    grid = [
        [
            [
                [
                    answer(occasion, bike, _read(low, high)) if high >= low else None
                    for high in TEMPS
                ]
                for low in TEMPS
            ]
            for bike in BIKE
        ]
        for occasion in d.OCCASIONS
    ]
    days = [
        [
            [day(bike, _read(low, high)) if high >= low else None for high in TEMPS]
            for low in TEMPS
        ]
        for bike in BIKE
    ]
    return {
        "rules": list(rules),
        "pieces": [{k: getattr(p, k) for k in _PIECE_KEYS} for p in WARDROBE],
        "constants": _constants(),
        "inputs": {
            "temps": list(TEMPS),
            "occasions": list(d.OCCASIONS),
            "bike": list(BIKE),
        },
        "grid": grid,
        "days": days,
        "answers": answers.items,
        "blocks": blocks.items,
    }


def render(doc: dict[str, Any]) -> str:
    """The file's text: compact, UTF-8 as written, one trailing newline."""
    return json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"
