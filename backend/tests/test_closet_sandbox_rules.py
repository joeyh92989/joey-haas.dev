"""closet.domain: the temperature behind each target and the rule that keeps a
piece out (#1298). Every garment here is invented."""

import itertools
from datetime import date, timedelta

import pytest

from closet import domain as closet
from closet.domain import Piece, Request

DAY = date(2026, 11, 10)


def read(low: int, high: int) -> closet.WeatherRead:
    return closet.WeatherRead(low, high, wet=False, snow=False, forecast=True)


def make(id: str, category: str, **kw) -> Piece:
    kw.setdefault("name", f"{category} {id}")
    kw.setdefault("warmth", 3)
    kw.setdefault("formality", 2)
    return Piece(id=id, category=category, **kw)


def failed(
    pieces: list[Piece], req: Request, rd: closet.WeatherRead
) -> tuple[closet.Candidates, dict[str, dict[str, str]]]:
    found = closet.candidates(pieces, req, rd)
    return found, closet.failed_rules(pieces, req, rd, found)


# --- the temperatures --------------------------------------------------------


def test_target_sources_on_a_biked_coat_day() -> None:
    rd = read(40, 60)
    assert "outer" in closet.layer_slots(rd, True)
    sources = closet.target_sources(rd, True)
    assert tuple(sources) == closet.SLOT_ORDER
    assert sources == {
        "outer": 35,
        "mid": 45,
        "top": 60,
        "bottom": 50,
        "shoes": 35,
        "accessory": 35,
    }


def test_target_sources_mid_without_a_coat_reads_the_morning() -> None:
    assert closet.target_sources(read(55, 80), False)["mid"] == 55


def test_targets_are_warmth_for_over_the_sources() -> None:
    for low, swing, bike in itertools.product(
        range(0, 101, 3), (0, 7, 25), (False, True)
    ):
        rd = read(low, low + swing)
        assert closet.targets(rd, bike) == {
            slot: closet.warmth_for(temp)
            for slot, temp in closet.target_sources(rd, bike).items()
        }


def test_named_numbers_are_the_ones_in_use() -> None:
    for degrees, warmth in closet.WARMTH_BANDS:
        assert closet.warmth_for(degrees) == warmth
        assert closet.warmth_for(degrees - 1) != warmth
    assert closet.warmth_for(-20) == closet.COLDEST_WARMTH
    rd = read(20, 40)
    sources = closet.target_sources(rd, False)
    assert sources["mid"] - sources["outer"] == closet.UNDER_COAT_DEGREES
    assert closet.GRAPHIC_OCCASION == "office"


def test_formality_band_widens_and_clamps() -> None:
    assert closet.formality_band("wfh") == (1, 3)
    assert closet.formality_band("wfh", 1) == (1, 4)
    assert closet.formality_band("event", 1) == (2, 5)
    assert closet.formality_band("something else") == (1, 5)


# --- the failing rule --------------------------------------------------------


def test_each_piece_left_out_names_its_first_failing_rule() -> None:
    pieces = [
        make("t1", "top"),
        make("t2", "top"),
        make("t3", "top"),
        make("t-no", "top"),
        make("t-wash", "top", in_hamper=True),
        make("t-linen", "top", name="linen shirt"),
        make("t-formal", "top", formality=5),
        make("t-untagged", "top", warmth=None),
        make("t-worn", "top", last_worn=DAY - timedelta(days=2)),
        make("s-dress", "shoes", name="dress shoes"),
    ]
    req = Request(DAY, "wfh", bike=True, excluded=frozenset({"t-no"}))
    _, out = failed(pieces, req, read(45, 65))
    assert out["top"] == {
        "t-no": "turned_down",
        "t-wash": "laundry",
        "t-linen": "season",
        "t-formal": "formality",
        "t-untagged": "tagged",
        "t-worn": "repeat",
    }
    assert out["shoes"] == {"s-dress": "bike"}
    assert out["bottom"] == {}


def test_a_tried_step_that_added_nothing_is_not_lifted() -> None:
    # Formality adds a piece; season and untagged are tried and add nothing.
    pieces = [
        make("t1", "top"),
        make("t-smart", "top", formality=4),
        make("t-both", "top", name="linen blazer shirt", formality=5),
    ]
    found, out = failed(pieces, Request(DAY, "wfh"), read(45, 65))
    assert found.relaxed["top"] == ("formality",)
    assert found.short["top"] == 2
    # Lifting every tried step would blame "formality".
    assert out["top"] == {"t-both": "season"}


def test_nothing_is_lifted_for_a_slot_that_no_step_filled() -> None:
    pieces = [make("t-both", "top", name="linen blazer shirt", formality=5)]
    found, out = failed(pieces, Request(DAY, "wfh"), read(45, 65))
    assert "top" not in found.relaxed
    assert out["top"] == {"t-both": "season"}


def test_steps_before_the_last_recorded_one_are_lifted() -> None:
    # Only "untagged" adds a piece, so formality and season are lifted too.
    pieces = [
        make("t1", "top"),
        make("t-untagged", "top", warmth=None),
        make(
            "t-worn",
            "top",
            name="linen tee",
            formality=4,
            last_worn=DAY - timedelta(days=1),
        ),
    ]
    found, out = failed(pieces, Request(DAY, "wfh"), read(45, 65))
    assert found.relaxed["top"] == ("untagged",)
    assert out["top"] == {"t-worn": "repeat"}


def test_the_fixed_slot_is_not_listed() -> None:
    pieces = [
        make("t1", "top"),
        make("t-wash", "top", in_hamper=True),
        make("b-wash", "bottom", in_hamper=True),
    ]
    found, out = failed(pieces, Request(DAY, "wfh", lock="t1"), read(65, 75))
    assert set(out) == set(found.slots) - {"top"}
    assert out["bottom"] == {"b-wash": "laundry"}


@pytest.mark.parametrize("occasion", closet.OCCASIONS)
def test_failed_rules_and_the_ranked_pieces_split_each_slot(occasion: str) -> None:
    pieces = [
        make(f"{slot}-{formality}-{kind}", slot, name=kind, formality=formality)
        for slot in closet.SLOT_ORDER
        for formality in (1, 3, 5)
        for kind in ("plain", "linen", "dress")
    ]
    for low, bike in itertools.product((10, 45, 70), (False, True)):
        req = Request(DAY, occasion, bike=bike)
        found, out = failed(pieces, req, read(low, low + 20))
        assert tuple(out) == found.slots
        for slot in found.slots:
            ranked = {s.piece.id for s in found.by_slot[slot]}
            everything = {p.id for p in pieces if p.category == slot}
            assert len(everything) <= closet.CANDIDATES_PER_SLOT  # no cap cut
            assert ranked.isdisjoint(out[slot])
            assert ranked | set(out[slot]) == everything
