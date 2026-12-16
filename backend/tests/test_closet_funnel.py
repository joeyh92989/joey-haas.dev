"""closet.funnel: the per-slot counts agree with the picker, rule by rule.

The fixture is synthetic: about thirty generic pieces over five slots.
`_old_eligible` and `_old_pool` are the filter as it was before the `RULES`
table, kept here until the equivalence test proves the table picks the same
pieces.
"""

import itertools
import json
from datetime import date, timedelta
from pathlib import Path

import pytest

from closet import domain as closet
from closet.domain import Piece, Request

DAY = date(2026, 11, 10)
SLOTS = ("outer", "mid", "top", "bottom", "shoes")


def read(low: int, high: int) -> closet.WeatherRead:
    return closet.WeatherRead(low, high, wet=False, snow=False, forecast=True)


def make(id: str, category: str, **kw) -> Piece:
    kw.setdefault("name", f"{category} {id}")
    kw.setdefault("warmth", 3)
    kw.setdefault("formality", 3)
    return Piece(id=id, category=category, **kw)


def closet_pieces() -> list[Piece]:
    tops = [make(f"t{i}", "top") for i in range(6)]
    tops += [
        make("t-linen", "top", name="linen shirt"),
        make("t-formal", "top", formality=5),
        make("t-casual", "top", formality=1),
        make("t-untagged", "top", warmth=None),
        make("t-worn", "top", last_worn=DAY - timedelta(days=2)),
        make("t-excluded", "top"),
        make("t-held", "top"),
    ]
    bottoms = [make(f"b{i}", "bottom") for i in range(4)]
    bottoms += [
        make("b-shorts", "bottom", name="denim shorts", formality=2),
        make("b-wide", "bottom", name="wide cuffed chinos"),
        make("b-untagged", "bottom", formality=None),
    ]
    shoes = [make(f"s{i}", "shoes") for i in range(2)]
    shoes += [make("s-dress", "shoes", formality=4, name="dress shoes")]
    mids = [make("m0", "mid"), make("m1", "mid", formality=5)]
    outers = [
        make("o0", "outer"),
        make("o-long", "outer", name="long coat"),
        make("o-untagged", "outer", warmth=None),
    ]
    return tops + bottoms + shoes + mids + outers


EXCLUDED = frozenset({"t-excluded", "t-held"})
HELD = frozenset({"t-held"})


def request(occasion="office", bike=False, **kw) -> Request:
    kw.setdefault("excluded", EXCLUDED)
    return Request(DAY, occasion, bike=bike, **kw)


# --- the filter as it was, for the equivalence proof -------------------------


def _old_eligible(piece, req, rd, lifted=frozenset()):
    return (
        ("season" in lifted or not closet.clearly_out_of_season(piece, rd))
        and closet.fits_occasion(piece, req.occasion, 1 if "formality" in lifted else 0)
        and ("untagged" in lifted or closet.is_tagged(piece))
        and (not req.bike or closet.bike_ok(piece))
    )


def _old_pool(pieces, slot, req, rd, skip=None):
    lifted: frozenset[str] = frozenset()
    steps = []

    def pool():
        return [
            p
            for p in pieces
            if p.category == slot
            and p.id != skip
            and p.id not in req.excluded
            and _old_eligible(p, req, rd, lifted)
            and not closet.worn_recently(p, req.day, req.repeat_top_days)
        ]

    found = pool()
    for step in closet.RELAX_STEPS:
        if len(found) >= closet.MIN_POOL:
            break
        lifted |= {step}
        wider = pool()
        if len(wider) > len(found):
            steps.append(step)
        found = wider
    return found, tuple(steps)


SCENARIOS = list(itertools.product(("office", "weekend"), (False, True), (34, 60)))


@pytest.mark.parametrize("occasion, bike, low", SCENARIOS)
def test_the_rules_table_picks_what_the_old_filter_picked(occasion, bike, low):
    pieces, req, rd = closet_pieces(), request(occasion, bike), read(low, low + 20)
    for piece in pieces:
        for lifted in (
            frozenset(),
            frozenset({"season"}),
            frozenset({"formality", "untagged"}),
            frozenset(closet.RELAX_STEPS),
        ):
            assert closet.eligible(piece, req, rd, lifted) == _old_eligible(
                piece, req, rd, lifted
            )
    for slot in SLOTS:
        assert closet.slot_pool(pieces, slot, req, rd) == _old_pool(
            pieces, slot, req, rd
        )


# --- the funnel against the picker -------------------------------------------


@pytest.mark.parametrize("occasion, bike, low", SCENARIOS)
def test_every_slot_agrees_with_slot_pool_and_candidates(occasion, bike, low):
    pieces, req, rd = closet_pieces(), request(occasion, bike), read(low, low + 20)
    found = closet.candidates(pieces, req, rd)
    got = closet.funnel(pieces, req, rd, held=HELD)
    assert tuple(got) == found.slots
    for slot, f in got.items():
        pool, _ = closet.slot_pool(pieces, slot, req, rd)
        assert f.pool == len(pool)
        assert [r.step for r in f.relaxed] == list(found.relaxed.get(slot, ()))
        assert f.short == (slot in found.short)
        strict = [
            p
            for p in pieces
            if p.category == slot
            and p.id not in req.excluded
            and closet.eligible(p, req, rd)
            and not closet.worn_recently(p, DAY, req.repeat_top_days)
        ]
        assert f.stages[-1].count == len(strict)
    assert found.fit == sum(f.pool for f in got.values() if not f.fixed)


def test_stages_appear_only_when_they_apply():
    pieces = closet_pieces()
    warm = closet.funnel(pieces, request(), read(60, 75), held=HELD)
    cold = closet.funnel(pieces, request(bike=True), read(34, 50), held=HELD)

    def keys(f, slot):
        return [s.rule for s in f[slot].stages]

    assert "season" not in keys(warm, "top") and "season" in keys(cold, "top")
    assert "bike" not in keys(warm, "top") and "bike" in keys(cold, "top")
    assert "repeat" in keys(warm, "top")
    assert "repeat" not in keys(warm, "bottom")
    assert "held" in keys(warm, "top") and "held" not in keys(warm, "bottom")


def test_held_is_not_counted_as_turned_down():
    got = closet.funnel(closet_pieces(), request(), read(60, 75), held=HELD)
    top = {s.rule: s.count for s in got["top"].stages}
    # 13 tops; only t-excluded was turned down, t-held is the week's.
    assert top["turned_down"] == 12
    assert top["held"] == 11


def test_a_hamper_piece_is_its_own_stage_and_in_no_pool():
    pieces = [*closet_pieces(), make("t-hamper", "top", in_hamper=True)]
    got = closet.funnel(pieces, request(), read(60, 75), held=HELD)
    top = {s.rule: s.count for s in got["top"].stages}
    # 14 tops; t-excluded is turned down, the hamper piece leaves next.
    assert top["turned_down"] == 13
    assert top["laundry"] == 12
    assert top["held"] == 11
    assert [s.rule for s in got["top"].stages][:2] == ["turned_down", "laundry"]
    pool, _ = closet.slot_pool(pieces, "top", request(), read(60, 75))
    assert "t-hamper" not in {p.id for p in pool}


def test_the_hamper_is_never_relaxed_even_for_a_short_slot():
    # One clean top, one in the wash: the slot stays short, the dirty piece
    # is not brought back by any relaxation step.
    pieces = [make("t0", "top"), make("t1", "top", in_hamper=True)]
    pool, steps = closet.slot_pool(pieces, "top", request(), read(60, 75))
    assert [p.id for p in pool] == ["t0"]
    assert "laundry" not in steps


def test_locked_and_photo_slots_are_fixed_and_never_short():
    pieces = closet_pieces()
    locked = closet.funnel(pieces, request(lock="t0"), read(60, 75))
    assert locked["top"] == closet.SlotFunnel(fixed="lock")
    assert not locked["top"].short and locked["bottom"].fixed is None
    hat = make("h0", "accessory")
    photo = closet.funnel(pieces, request(extra=hat), read(60, 75))
    assert photo["accessory"] == closet.SlotFunnel(fixed="photo")
    found = closet.candidates(pieces, request(lock="t0"), read(60, 75))
    assert "top" not in found.short
    assert found.fit == sum(f.pool for f in locked.values() if not f.fixed)


# --- literal counts: a reorder of RULES fails ---------------------------------

LITERAL_DAY = (request("office", True), read(34, 50))


def _literal():
    req, rd = LITERAL_DAY
    return closet.funnel_out(closet.funnel(closet_pieces(), req, rd, held=HELD))


def test_the_literal_scenario_counts_every_stage():
    assert _literal() == LITERAL_FUNNEL


# Office, bike on, low 34. One JSON file is the source for both sides: the
# frontend's `src/testing/funnelFixture.js` is checked against it by a vitest.
LITERAL_FUNNEL: dict = json.loads(
    (Path(__file__).parent / "fixtures" / "funnel_literal.json").read_text()
)


def test_the_literal_is_the_shared_json_file_and_pins_the_counts():
    # The counts are pinned in the JSON file itself; a reorder of RULES changes
    # `_literal()` and fails the test above, the frontend copy fails its own.
    assert set(LITERAL_FUNNEL) == set(SLOTS)
    assert LITERAL_FUNNEL["top"]["pool"] == 6
    assert [s["rule"] for s in LITERAL_FUNNEL["top"]["stages"]] == [
        "turned_down",
        "laundry",
        "held",
        "season",
        "formality",
        "tagged",
        "bike",
        "repeat",
    ]


def test_a_transient_piece_is_in_no_pool_and_no_total():
    photo = make("p0", "top", transient=True)
    pieces = closet_pieces()
    req, rd = request(), read(60, 75)
    base = closet.funnel(pieces, req, rd, held=HELD)
    got = closet.funnel([*pieces, photo], req, rd, held=HELD)
    assert got["top"].total == base["top"].total
    assert got["top"].pool == base["top"].pool
    pool, _ = closet.slot_pool([*pieces, photo], "top", req, rd)
    assert photo not in pool and len(pool) == got["top"].pool


def test_min_pool_one_keeps_a_strict_pool_and_relaxes_an_empty_one_to_one():
    # office is 2-4: one strict pair, a formality-5 pair, an untagged pair
    strict = make("s-ok", "shoes", formality=3)
    wide = make("s-wide", "shoes", formality=5)
    untagged = make("s-un", "shoes", warmth=None, formality=None)
    req, rd = request(), read(60, 75)
    pool, steps = closet.slot_pool(
        [strict, wide, untagged], "shoes", req, rd, min_pool=1
    )
    assert [p.id for p in pool] == ["s-ok"]
    assert steps == ()
    # default still relaxes to MIN_POOL
    pool, steps = closet.slot_pool([strict, wide, untagged], "shoes", req, rd)
    assert len(pool) == closet.MIN_POOL
    assert steps
    # empty strict pool: one step to the first piece, no further
    pool, steps = closet.slot_pool([wide, untagged], "shoes", req, rd, min_pool=1)
    assert [p.id for p in pool] == ["s-wide"]
    assert steps == ("formality",)
