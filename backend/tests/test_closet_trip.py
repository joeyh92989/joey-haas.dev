"""closet_trip.py: the pure capsule solver for trip packing (#845)."""

import random
from datetime import date, timedelta

import pytest

from closet import domain as closet
from closet import trip as closet_trip
from closet.domain import Piece
from closet.trip import TripDay, plan_trip

START = date(2026, 6, 1)  # a Monday, in the middle of summer


def piece(id: str, category: str, **kw) -> Piece:
    kw.setdefault("name", f"{category} {id}")
    kw.setdefault("warmth", 3)
    kw.setdefault("formality", 3)
    return Piece(id=id, category=category, **kw)


def trip(
    count: int, occasion: str = "office", low: int = 65, high: int = 75
) -> list[TripDay]:
    return [
        TripDay(START + timedelta(days=i), occasion, low, high) for i in range(count)
    ]


def closet_of(tops: int = 12, bottoms: int = 1, shoes: int = 1) -> list[Piece]:
    return (
        [piece(f"t{i}", "top", name=f"Test tee {i:02d}") for i in range(tops)]
        + [piece(f"b{i}", "bottom", name=f"Navy chinos {i}") for i in range(bottoms)]
        + [piece(f"s{i}", "shoes", name=f"Test boots {i}") for i in range(shoes)]
    )


def worn(plan, day: date) -> dict[str, str]:
    day_plan = next(d for d in plan.days if d.day == day)
    assert day_plan.outfit is not None
    return {slot: p.id for slot, p in day_plan.outfit.pieces}


def capsule_ids(plan, slot: str) -> list[str]:
    return [i.piece.id for i in plan.capsule if i.slot == slot]


# --- coverage and set cover -------------------------------------------------


def test_two_bottoms_that_fit_every_day_pack_one():
    pieces = closet_of(bottoms=2)
    plan = plan_trip(pieces, trip(5))
    assert len(capsule_ids(plan, "bottom")) == 1
    chosen = capsule_ids(plan, "bottom")[0]
    assert all(worn(plan, d.day)["bottom"] == chosen for d in plan.days)
    item = next(i for i in plan.capsule if i.slot == "bottom")
    assert item.days == tuple(d.day for d in trip(5))
    assert plan.gaps == ()


def test_one_piece_covering_every_day_beats_two_partial_ones():
    # A fits days 1-3 and B days 3-5 (formality bands), C fits all five.
    days = [
        TripDay(START + timedelta(days=i), occ, 65, 75)
        for i, occ in enumerate(["wfh", "wfh", "office", "event", "event"])
    ]
    pieces = [
        *closet_of(bottoms=0),
        piece("A", "bottom", name="Test shorts", formality=1),
        piece("B", "bottom", name="Test slacks", formality=5),
        piece("C", "bottom", name="Navy chinos", formality=3),
    ]
    plan = plan_trip(pieces, days)
    assert capsule_ids(plan, "bottom") == ["C"]
    item = next(i for i in plan.capsule if i.slot == "bottom")
    assert len(item.days) == 5


def test_set_cover_takes_the_largest_first_then_the_rest():
    # Three strict fits per band, so nothing relaxes and the bands stay
    # disjoint: P* fit the three office days, Q* the two event days.
    days = trip(3, "office") + [
        TripDay(START + timedelta(days=3 + i), "event", 65, 75) for i in range(2)
    ]
    office = [
        piece(f"P{i}", "bottom", name=f"Office {i}", formality=2) for i in range(3)
    ]
    event = [piece(f"Q{i}", "bottom", name=f"Event {i}", formality=5) for i in range(3)]
    pieces = [*closet_of(bottoms=0), *office, *event]
    plan = plan_trip(pieces, days)
    assert plan.gaps == ()
    assert [(i.piece.id, i.days) for i in plan.capsule if i.slot == "bottom"] == [
        ("P0", tuple(d.day for d in days[:3])),
        ("Q0", tuple(d.day for d in days[3:])),
    ]


def test_a_tagged_piece_goes_first_on_a_tie():
    # Strict pools hold tagged pieces only, so the two meet in the cover only
    # across days (#1143): the weekend day fits the tagged piece, the event day
    # has no strict fit and relaxes (to the untagged piece). Each covers one
    # day; the untagged one sorts first by name, so tagged-first is what puts
    # the tagged piece first.
    days = [
        TripDay(START, "weekend", 65, 75),
        TripDay(START + timedelta(days=1), "event", 65, 75),
    ]
    pieces = [
        *closet_of(bottoms=0),
        piece("u", "bottom", name="Aaa filler", warmth=None, formality=None),
        piece("t", "bottom", name="Zzz tagged", formality=1),
    ]
    plan = plan_trip(pieces, days)
    assert plan.days[1].relaxed["bottom"] == ("untagged",)
    assert capsule_ids(plan, "bottom") == ["t", "u"]


@pytest.mark.parametrize("bad", [0, -1])
def test_laundry_every_below_one_is_rejected(bad):
    with pytest.raises(ValueError):
        plan_trip(closet_of(), trip(3), laundry_every=bad)


def test_a_tie_goes_to_the_better_score_then_the_name():
    base = closet_of(bottoms=0)
    # same coverage; the warmth-3 piece scores higher than the warmth-1 one
    pieces = [
        *base,
        piece("z", "bottom", name="Aaa linen", warmth=2),
        piece("y", "bottom", name="Bbb wool", warmth=2),
        piece("x", "bottom", name="Ccc thin", warmth=5),
    ]
    plan = plan_trip(pieces, trip(3))
    assert capsule_ids(plan, "bottom") == ["z"]  # equal score: the name wins
    pieces = [
        *base,
        piece("z", "bottom", name="Aaa thin", warmth=5),
        piece("y", "bottom", name="Bbb mid", warmth=2),
        piece("x", "bottom", name="Ccc mid", warmth=2),
    ]
    plan = plan_trip(pieces, trip(3))
    assert capsule_ids(plan, "bottom") == ["y"]  # the score beats the name


# --- determinism ------------------------------------------------------------


def test_shuffled_pieces_give_an_equal_plan():
    pieces = closet_of(tops=8, bottoms=4, shoes=3)
    days = [*trip(6), TripDay(START + timedelta(days=6), "weekend", 40, 55)]
    expected = plan_trip(pieces, days, laundry_every=3)
    rng = random.Random(7)
    for _ in range(5):
        shuffled = pieces[:]
        rng.shuffle(shuffled)
        assert plan_trip(shuffled, list(reversed(days)), laundry_every=3) == expected


# --- tops and laundry -------------------------------------------------------


def test_laundry_every_four_packs_four_tops_over_ten_days():
    plan = plan_trip(closet_of(tops=12), trip(10), laundry_every=4)
    tops = capsule_ids(plan, "top")
    assert len(tops) == 4
    day1, day5 = START, START + timedelta(days=4)
    assert worn(plan, day5)["top"] == worn(plan, day1)["top"]
    assert plan.gaps == ()


def test_without_laundry_every_day_gets_its_own_top():
    plan = plan_trip(closet_of(tops=12), trip(10))
    assert len(capsule_ids(plan, "top")) == 10
    assert len({worn(plan, d.day)["top"] for d in plan.days}) == 10


def test_a_short_closet_repeats_tops_with_no_gap():
    plan = plan_trip(closet_of(tops=3), trip(10))
    assert len(capsule_ids(plan, "top")) == 3
    assert plan.gaps == ()
    assert all(d.outfit is not None for d in plan.days)
    top_days = [i.days for i in plan.capsule if i.slot == "top"]
    assert sum(len(d) for d in top_days) == 10


# --- layers -----------------------------------------------------------------


def test_a_cold_day_packs_outer_and_mid_and_a_warm_day_neither():
    pieces = [
        *closet_of(),
        piece("o", "outer", name="Test parka", warmth=5),
        piece("m", "mid", name="Test fleece", warmth=3),
    ]
    cold = plan_trip(pieces, trip(2, low=30, high=40))
    assert capsule_ids(cold, "outer") == ["o"]
    assert capsule_ids(cold, "mid") == ["m"]
    warm = plan_trip(pieces, trip(2, low=65, high=75))
    assert capsule_ids(warm, "outer") == []
    assert capsule_ids(warm, "mid") == []
    assert "outer" not in worn(warm, START)


def test_a_mixed_trip_packs_one_outer_covering_only_the_cold_days():
    pieces = [
        *closet_of(),
        piece("o", "outer", name="Test parka", warmth=5),
        piece("m", "mid", name="Test fleece", warmth=3),
    ]
    days = [
        TripDay(START, "office", 30, 40),
        TripDay(START + timedelta(days=1), "office", 65, 75),
        TripDay(START + timedelta(days=2), "office", 32, 42),
    ]
    plan = plan_trip(pieces, days)
    outers = [i for i in plan.capsule if i.slot == "outer"]
    assert len(outers) == 1
    assert outers[0].days == (START, START + timedelta(days=2))
    assert "outer" not in worn(plan, START + timedelta(days=1))


# --- gaps -------------------------------------------------------------------


def test_a_day_no_shoes_fit_is_a_named_gap_and_the_rest_still_plan():
    pieces = [*closet_of(shoes=0), piece("s", "shoes", name="Test slides", formality=1)]
    days = [*trip(2), TripDay(START + timedelta(days=2), "event", 65, 75)]
    plan = plan_trip(pieces, days)
    assert plan.gaps == ((START + timedelta(days=2), "shoes"),)
    assert worn(plan, START)["shoes"] == "s"
    event = plan.days[2]
    assert event.gaps == ("shoes",)
    assert event.outfit is not None  # the other slots still dress it
    assert "shoes" not in dict(event.outfit.pieces)


def test_nothing_wearable_gives_no_outfit_and_every_gap():
    plan = plan_trip([], trip(1))
    assert plan.days[0].outfit is None
    assert set(plan.days[0].gaps) == {"top", "bottom", "shoes"}
    assert plan.capsule == ()


# --- home history ignored (D4) ----------------------------------------------


def test_home_history_does_not_change_the_choice():
    plain = closet_of(bottoms=2)
    worn_hard = [
        piece(
            p.id,
            p.category,
            name=p.name,
            last_worn=START - timedelta(days=1),
            wears_30=12,
        )
        if p.id in ("b0", "t0", "s0")
        else p
        for p in plain
    ]
    assert plan_trip(worn_hard, trip(5)) == plan_trip(plain, trip(5))


def test_a_piece_in_the_hamper_is_packable():
    pieces = [
        piece("b0", "bottom", name="Navy chinos", in_hamper=True),
        piece("s0", "shoes", name="Test boots", in_hamper=True),
        piece("t0", "top", name="Test tee", in_hamper=True),
    ]
    plan = plan_trip(pieces, trip(1))
    assert plan.gaps == ()
    assert worn(plan, START) == {"top": "t0", "bottom": "b0", "shoes": "s0"}


def test_a_transient_piece_is_never_packed():
    pieces = [
        *closet_of(tops=1),
        piece("tr", "bottom", name="Photo pants", transient=True, warmth=3),
    ]
    plan = plan_trip(pieces, trip(2))
    assert all(i.piece.id != "tr" for i in plan.capsule)
    assert capsule_ids(plan, "bottom") == ["b0"]


# --- rank parity ------------------------------------------------------------


def test_a_pool_ranks_as_candidates_ranks_it():
    pieces = [
        piece("t1", "top", name="Zed tee", warmth=3),
        piece("t2", "top", name="Amy tee", warmth=2),
        piece("t3", "top", name="Bob tee", warmth=4, formality=2),
        piece("t4", "top", name="Untagged tee", warmth=None, formality=None),
        piece("t5", "top", name="Cal tee", warmth=3),
        *closet_of(tops=0),
    ]
    day = TripDay(START, "office", 55, 72)
    request = closet.Request(
        day.day, day.occasion, repeat_top_days=0, repeat_outfit_weeks=0
    )
    read = closet.WeatherRead(55, 72, wet=False, snow=False, forecast=False, typed=True)
    expected = closet.candidates(pieces, request, read).by_slot
    for slot in expected:
        pool, _ = closet.slot_pool(pieces, slot, request, read)
        ranked = closet_trip.rank_pool(
            pool, closet.targets(read, False)[slot], day.occasion, day.day, False
        )
        got = [s.piece.id for s in ranked][: closet.CANDIDATES_PER_SLOT]
        assert got == [s.piece.id for s in expected[slot]]
        assert [s.score for s in ranked][: closet.CANDIDATES_PER_SLOT] == [
            s.score for s in expected[slot]
        ]


def test_the_plan_reads_each_day_as_typed_and_records_relaxation():
    plan = plan_trip(closet_of(), trip(1, low=40, high=50))
    read = plan.days[0].read
    assert (read.low, read.high, read.typed, read.wet, read.snow) == (
        40,
        50,
        True,
        False,
        False,
    )
    assert plan.days[0].gaps == ("outer",)  # no outer piece in this closet


def test_a_relaxed_slot_is_recorded_on_the_day():
    pieces = [
        *closet_of(bottoms=0),
        piece("b", "bottom", name="Navy chinos", formality=2),
    ]
    plan = plan_trip(pieces, trip(1, "event"))
    assert plan.days[0].relaxed["bottom"] == ("formality",)
    assert worn(plan, START)["bottom"] == "b"


def test_an_event_day_packs_the_formal_pair_not_a_relaxed_casual_one():
    # #1143: relaxing a short pool to three pieces let the casual pair into
    # the event day's pool; it then won the cover and the formal pair was
    # never packed. Bands: weekend 1-3, event 3-5, so 2 and 4 each fit one.
    days = [
        TripDay(START, "event", 65, 75),
        *(TripDay(START + timedelta(days=i), "weekend", 65, 75) for i in (1, 2, 3)),
    ]
    pieces = [
        *closet_of(shoes=0),
        piece("casual", "shoes", name="Casual sneakers", formality=2),
        piece("formal", "shoes", name="Formal oxfords", formality=4),
    ]
    plan = plan_trip(pieces, days)
    assert sorted(capsule_ids(plan, "shoes")) == ["casual", "formal"]
    assert worn(plan, START)["shoes"] == "formal"
    assert "shoes" not in plan.days[0].relaxed
    for d in days[1:]:
        assert worn(plan, d.day)["shoes"] == "casual"
    spans = {i.piece.id: len(i.days) for i in plan.capsule if i.slot == "shoes"}
    assert spans == {"formal": 1, "casual": 3}


def test_an_empty_strict_pool_relaxes_only_to_the_first_piece():
    # No tagged bottom fits an event strictly; the formality step adds one, and
    # the solver stops there rather than lifting `untagged` to reach three.
    pieces = [
        *closet_of(bottoms=0),
        piece("b2", "bottom", name="Navy chinos", formality=2),
        piece("u", "bottom", name="Aaa untagged", warmth=None, formality=None),
    ]
    plan = plan_trip(pieces, trip(1, "event"))
    day = plan.days[0]
    assert day.relaxed["bottom"] == ("formality",)
    assert worn(plan, START)["bottom"] == "b2"
    assert capsule_ids(plan, "bottom") == ["b2"]


def test_a_top_slot_still_relaxes_to_three_pieces():
    # tops are one per distinct piece per day, so their pool keeps MIN_POOL
    pieces = [
        piece("t1", "top", name="Formal shirt", formality=3),
        piece("t2", "top", name="Tee two", formality=2),
        piece("t3", "top", name="Tee three", formality=2),
        piece("b", "bottom", name="Navy chinos", formality=4),
        piece("s", "shoes", name="Test boots", formality=4),
    ]
    plan = plan_trip(pieces, trip(1, "event"))
    assert plan.days[0].relaxed["top"] == ("formality",)


def test_planning_does_not_mutate_its_inputs():
    pieces = closet_of(bottoms=2)
    before = list(pieces)
    plan_trip(pieces, trip(3))
    assert pieces == before


# --- day_pool ---------------------------------------------------------------


def _pool_closet() -> list[Piece]:
    return [
        *closet_of(tops=5, bottoms=2, shoes=2),
        piece("o", "outer", name="Test parka", warmth=5),
        piece("m", "mid", name="Test fleece", warmth=3),
        piece("tr", "top", name="Photo tee", transient=True),
    ]


def _plan_pool(pieces: list[Piece], day: TripDay, slot: str):
    neutral = [closet_trip._neutral(p) for p in pieces if not p.transient]
    return closet_trip._build_day(day, neutral).ranked[slot]


@pytest.mark.parametrize("slot", ["top", "bottom", "shoes", "mid", "outer"])
def test_day_pool_matches_the_pool_plan_trip_ranks(slot):
    day = TripDay(START, "office", 30, 40)
    pieces = _pool_closet()
    got = closet_trip.day_pool(pieces, day, slot)
    assert got == _plan_pool(pieces, day, slot)
    assert got


def test_day_pool_is_deterministic_and_order_independent():
    day = TripDay(START, "office", 65, 75)
    pieces = _pool_closet()
    first = closet_trip.day_pool(pieces, day, "top")
    shuffled = pieces[:]
    random.Random(7).shuffle(shuffled)
    assert closet_trip.day_pool(pieces, day, "top") == first
    assert closet_trip.day_pool(shuffled, day, "top") == first


def test_day_pool_excludes_transient_pieces():
    day = TripDay(START, "office", 65, 75)
    ids = [s.piece.id for s in closet_trip.day_pool(_pool_closet(), day, "top")]
    assert "tr" not in ids
    assert ids


def test_day_pool_rejects_a_slot_the_day_lacks():
    day = TripDay(START, "office", 90, 100)
    with pytest.raises(ValueError):
        closet_trip.day_pool(_pool_closet(), day, "outer")
    with pytest.raises(ValueError):
        closet_trip.day_pool(_pool_closet(), day, "hat")


def test_day_pool_ignores_home_history():
    day = TripDay(START, "office", 65, 75)
    plain = _pool_closet()
    hard = [
        piece(
            p.id,
            p.category,
            name=p.name,
            warmth=p.warmth,
            formality=p.formality,
            last_worn=START - timedelta(days=1),
            wears_30=12,
            in_hamper=True,
        )
        if p.id in ("b0", "t0", "s0")
        else p
        for p in plain
    ]
    for slot in ("top", "bottom", "shoes"):
        assert closet_trip.day_pool(hard, day, slot) == closet_trip.day_pool(
            plain, day, slot
        )
