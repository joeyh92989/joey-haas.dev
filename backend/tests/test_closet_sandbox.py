"""The public closet sandbox's answers file (#1298): what `closet/sandbox.py`
builds, decoded and held against the real rules, and the committed file held
against what it builds."""

import gzip
import json
import os
import subprocess
import sys
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from closet import domain as d
from closet import sandbox

BACKEND = Path(__file__).resolve().parent.parent
FILE = BACKEND.parent / "frontend" / "src" / "content" / "closet-sandbox.json"
SCRIPT = "scripts/record_closet_sandbox.py"
COMMAND = f"cd backend && ./.venv/bin/python {SCRIPT}"
MAX_RAW_BYTES = 200_000
MAX_GZIP_BYTES = 20_000


@pytest.fixture(scope="module")
def text() -> str:
    return sandbox.render(sandbox.build())


@pytest.fixture(scope="module")
def doc(text: str) -> dict[str, Any]:
    return json.loads(text)


def combinations() -> Iterator[tuple[tuple[int, int, int, int], d.Request, Any]]:
    """Every input of the page, with where its answer sits in `grid`."""
    for o, occasion in enumerate(d.OCCASIONS):
        for b, bike in enumerate((False, True)):
            for i, low in enumerate(sandbox.TEMPS):
                for j, high in enumerate(sandbox.TEMPS):
                    if high < low:
                        continue
                    read = d.WeatherRead(
                        low, high, wet=False, snow=False, forecast=False, typed=True
                    )
                    request = d.Request(sandbox.DAY, occasion, bike=bike)
                    yield (o, b, i, j), request, read


def in_slot(slot: str) -> set[str]:
    return {p.id for p in sandbox.WARDROBE if p.category == slot}


def test_the_committed_file_is_what_the_rules_give_now(text: str) -> None:
    assert FILE.read_text(encoding="utf-8") == text, (
        f"{FILE.name} is out of date. Run: {COMMAND}"
    )


def test_the_script_writes_what_render_returns(tmp_path: Path, text: str) -> None:
    out = tmp_path / "out.json"
    subprocess.run(
        [sys.executable, SCRIPT, "--out", str(out)],
        cwd=BACKEND,
        check=True,
        capture_output=True,
    )
    assert out.read_bytes() == text.encode()


@pytest.mark.parametrize("seed", ["0", "1"])
def test_the_bytes_do_not_depend_on_the_hash_seed(seed: str, text: str) -> None:
    code = "import sys; from closet import sandbox as s; "
    code += "sys.stdout.buffer.write(s.render(s.build()).encode())"
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=BACKEND,
        env={**os.environ, "PYTHONHASHSEED": seed},
        check=True,
        capture_output=True,
    )
    assert result.stdout == text.encode()


def test_failed_rules_clears_exactly_the_ranked_pieces() -> None:
    sizes: set[int] = set()
    for _, request, read in combinations():
        found = d.candidates(sandbox.WARDROBE, request, read)
        failed = d.failed_rules(sandbox.WARDROBE, request, read, found)
        assert set(failed) == set(found.slots)
        for slot in found.slots:
            ranked = {s.piece.id for s in found.by_slot[slot]}
            assert ranked.isdisjoint(failed[slot])
            assert ranked | set(failed[slot]) == in_slot(slot)
            sizes.add(len(ranked))
    assert 2 in sizes, "no slot ends with 2 pieces, so the short case is untested"


def strict_failures(
    piece: d.Piece, slot: str, request: d.Request, read: d.WeatherRead
) -> list[str]:
    """Every rule the piece fails with nothing loosened, in `RULES` order."""
    return [
        key
        for key, applies, passes in d.RULES
        if applies(slot, request, read, False)
        and not passes(piece, request, read, frozenset(), frozenset())
    ]


def rows(
    doc: dict[str, Any], occasion: str, bike: bool, low: int, high: int, slot: str
) -> dict[str, set[tuple[str, str]]]:
    """One block's `out`, `still_out` and `let_in` as (piece id, rule) rows."""
    temps = doc["inputs"]["temps"]
    cell = doc["grid"][d.OCCASIONS.index(occasion)][int(bike)]
    answer = doc["answers"][cell[temps.index(low)][temps.index(high)]]
    block = doc["blocks"][answer["slots"][slot]]
    return {
        key: {(doc["pieces"][p]["id"], doc["rules"][r]) for p, r in block[key]}
        for key in ("out", "still_out", "let_in")
    }


def test_a_piece_the_bike_keeps_out_anyway_says_so(doc: dict[str, Any]) -> None:
    for slot, piece in (("shoes", "loafers"), ("outer", "overcoat")):
        found = rows(doc, "wfh", True, 40, 60, slot)
        assert (piece, "formality") in found["out"], piece
        assert (piece, "bike") in found["still_out"], piece


def test_a_piece_let_in_by_two_steps_names_both_rules(doc: dict[str, Any]) -> None:
    found = rows(doc, "event", True, 45, 60, "bottom")
    assert {("shorts", "season"), ("shorts", "formality")} <= found["let_in"]


def test_every_combination_decodes_to_what_the_rules_say(doc: dict[str, Any]) -> None:
    ids = [p["id"] for p in doc["pieces"]]
    pieces = {p.id: p for p in sandbox.WARDROBE}
    rules = doc["rules"]
    assert rules == [key for key, _, _ in d.RULES]
    for (o, b, i, j), request, read in combinations():
        found = d.candidates(sandbox.WARDROBE, request, read)
        failed = d.failed_rules(sandbox.WARDROBE, request, read, found)
        every_step = dict.fromkeys(found.slots, d.RELAX_STEPS)
        unloosenable = d.failed_rules(
            sandbox.WARDROBE, request, read, replace(found, relaxed=every_step)
        )
        answer = doc["answers"][doc["grid"][o][b][i][j]]
        day = doc["days"][b][i][j]

        assert day["sentence"] == d.read_sentence(read, request.bike)
        sources = d.target_sources(read, request.bike)
        assert day["read_from"] == {slot: sources[slot] for slot in found.slots}
        assert [[ids[p] for p in outfit] for outfit in answer["outfits"]] == [
            [piece.id for _, piece in outfit.pieces] for outfit in d.template(found)
        ]
        assert list(answer["slots"]) == list(found.slots)
        for slot, index in answer["slots"].items():
            block = doc["blocks"][index]
            ranked = [(ids[p], score) for p, score in block["ranked"]]
            assert ranked == [(s.piece.id, s.score) for s in found.by_slot[slot]]
            assert {ids[p]: rules[r] for p, r in block["out"]} == failed[slot]
            assert block["target"] == found.targets[slot]
            assert block["loosened"] == list(found.relaxed.get(slot, ()))
            assert (
                block["formality_target"] == (d.OCCASION_FORMALITY[request.occasion][2])
            )

            # The range quoted is the one the picker used: widened exactly
            # when the slot recorded a step, "formality" among them or not.
            widen = 1 if found.relaxed.get(slot) else 0
            assert block["formality"] == list(d.formality_band(request.occasion, widen))

            # Still out: another rule takes over with every step lifted.
            still_out = {ids[p]: rules[r] for p, r in block["still_out"]}
            assert len(still_out) == len(block["still_out"])
            assert still_out == {
                p: rule
                for p, rule in unloosenable[slot].items()
                if p in failed[slot] and failed[slot][p] != rule
            }

            # Let in: ranked, not in the pool with nothing loosened, one row
            # per rule it fails there.
            strict, _ = d.slot_pool(sandbox.WARDROBE, slot, request, read, min_pool=0)
            let_in = [(ids[p], rules[r]) for p, r in block["let_in"]]
            assert {p for p, _ in let_in} == {p for p, _ in ranked} - {
                p.id for p in strict
            }
            assert let_in == [
                (p, rule)
                for p, _ in ranked
                for rule in strict_failures(pieces[p], slot, request, read)
            ]


def feel(temp: int) -> str:
    for below, word in ((32, "freezing"), (45, "cold"), (60, "cool"), (75, "mild")):
        if temp < below:
            return word
    return "warm" if temp < 85 else "hot"


def test_the_sentence_says_layer_only_when_the_day_needs_one(
    doc: dict[str, Any],
) -> None:
    seen: set[tuple[bool, bool]] = set()  # (needs a layer, swing of 15 or more)
    for (_, b, i, j), request, read in combinations():
        sentence = doc["days"][b][i][j]["sentence"]
        layered = bool(d.layer_slots(read, request.bike))
        seen.add((layered, read.swing >= 15))
        where = f"low {read.low}, high {read.high}, bike {request.bike}"
        if not layered:
            assert "layer" not in sentence, where
            continue
        start, end = ("ride in", "ride home") if b else ("morning", "afternoon")
        expected = f"{feel(read.low).capitalize()} {start}, {feel(read.high)} {end}"
        if read.swing >= 15:
            expected += f" — layer for a {read.swing}° swing"
        assert sentence == expected + ".", where
    assert seen == {(False, False), (False, True), (True, False), (True, True)}


def test_the_grid_is_null_only_where_the_afternoon_is_colder(
    doc: dict[str, Any],
) -> None:
    temps = doc["inputs"]["temps"]
    assert temps == list(range(0, 101, 5))
    assert doc["inputs"]["occasions"] == list(d.OCCASIONS)
    assert doc["inputs"]["bike"] == [False, True]
    grids = [grid for by_bike in doc["grid"] for grid in by_bike] + doc["days"]
    assert len(grids) == 2 * len(d.OCCASIONS) + 2
    for grid in grids:
        assert len(grid) == len(temps)
        for i, row in enumerate(grid):
            assert [cell is None for cell in row] == [high < temps[i] for high in temps]


def test_answers_and_blocks_are_each_stored_once(doc: dict[str, Any]) -> None:
    for name in ("answers", "blocks"):
        stored = [json.dumps(item, sort_keys=True) for item in doc[name]]
        assert len(stored) == len(set(stored)), name


def test_every_combination_has_an_outfit_and_no_needed_slot_is_empty(
    doc: dict[str, Any],
) -> None:
    for answer in doc["answers"]:
        assert answer["outfits"] and answer["outfits"][0]
        for index in answer["slots"].values():
            assert doc["blocks"][index]["ranked"]


def test_every_piece_is_in_a_top_outfit_somewhere(doc: dict[str, Any]) -> None:
    led = {p for answer in doc["answers"] for p in answer["outfits"][0]}
    missing = [p["id"] for n, p in enumerate(doc["pieces"]) if n not in led]
    assert missing == []


def test_the_file_stays_small(text: str) -> None:
    raw = text.encode()
    assert len(raw) < MAX_RAW_BYTES
    assert len(gzip.compress(raw, mtime=0)) < MAX_GZIP_BYTES


def test_the_file_holds_only_the_listed_keys(doc: dict[str, Any]) -> None:
    assert set(doc) == {
        "rules",
        "pieces",
        "constants",
        "inputs",
        "grid",
        "days",
        "answers",
        "blocks",
    }
    for piece in doc["pieces"]:
        assert set(piece) == {
            "id",
            "name",
            "category",
            "subtype",
            "color_name",
            "primary_hex",
            "warmth",
            "formality",
            "graphic",
        }
    assert set(doc["inputs"]) == {"temps", "occasions", "bike"}
    for by_low in doc["days"]:
        for row in by_low:
            for day in filter(None, row):
                assert set(day) == {"sentence", "read_from"}
                assert set(day["read_from"]) <= set(d.SLOT_ORDER)
    for answer in doc["answers"]:
        assert set(answer) == {"outfits", "slots"}
        assert set(answer["slots"]) <= set(d.SLOT_ORDER)
    for block in doc["blocks"]:
        assert set(block) == {
            "target",
            "formality",
            "formality_target",
            "loosened",
            "ranked",
            "out",
            "still_out",
            "let_in",
        }


def domain_constants() -> dict[str, Any]:
    """What `constants` must hold, each value read from its domain name."""
    return {
        "linen_min_low": d.LINEN_MIN_LOW_F,
        "bike_chill": d.BIKE_CHILL,
        "under_coat": d.UNDER_COAT_DEGREES,
        "layer_below": [[deg, list(slots)] for deg, slots in d.LAYER_RULES],
        "swing_layer": d.SWING_LAYER,
        "warmth_bands": [list(band) for band in d.WARMTH_BANDS],
        "coldest_warmth": d.COLDEST_WARMTH,
        "min_pool": d.MIN_POOL,
        "graphic_penalty": d.WEIGHTS["graphic"],
        "graphic_occasion": d.GRAPHIC_OCCASION,
        "occasion_formality": {
            occasion: list(d.OCCASION_FORMALITY[occasion]) for occasion in d.OCCASIONS
        },
    }


def test_the_constants_are_the_domain_values(doc: dict[str, Any]) -> None:
    assert doc["constants"] == domain_constants()


def test_each_constant_is_read_from_its_own_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Some real values are equal (two are 5), so give each name its own.
    for n, name in enumerate(
        (
            "LINEN_MIN_LOW_F",
            "BIKE_CHILL",
            "UNDER_COAT_DEGREES",
            "SWING_LAYER",
            "COLDEST_WARMTH",
            "MIN_POOL",
        )
    ):
        monkeypatch.setattr(d, name, 901 + n)
    monkeypatch.setitem(d.WEIGHTS, "graphic", 911.0)
    assert sandbox.build()["constants"] == domain_constants()


def test_whole_degrees_are_written_as_integers(doc: dict[str, Any]) -> None:
    for by_low in doc["days"]:
        for row in by_low:
            for day in filter(None, row):
                for degrees in day["read_from"].values():
                    assert isinstance(degrees, int) or not degrees.is_integer()


def test_the_invented_pieces_carry_no_history() -> None:
    assert 15 <= len(sandbox.WARDROBE) <= 20
    assert len({p.id for p in sandbox.WARDROBE}) == len(sandbox.WARDROBE)
    for piece in sandbox.WARDROBE:
        assert piece.seasons == (), piece.id
        assert piece.last_worn is None, piece.id
        assert piece.wears_30 == 0, piece.id
        assert not piece.in_hamper, piece.id
        assert not piece.transient, piece.id
