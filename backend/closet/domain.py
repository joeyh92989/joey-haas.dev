"""Today's outfit without a model: the weather read, the filter, the ranking.

Pure: no FastAPI or database (tests/test_physical_imports.py holds it to
that). The routes (`closet/today/`) load garments, wears and the
profile into the dataclasses below; this module decides what fits the day
and in what order, and `closet/rank.py` asks the model to choose among what
is left. When the model cannot answer, `template()` here is the plan.

- **Slots.** Top, bottom and shoes every day; an outer and a mid layer as
  the morning asks for them (`layer_slots`). A locked or transient garment
  adds its own slot when the day would not have one (a hat, a coat on a
  warm morning).
- **Season windows** are month sets on the garment (`seasons`); an empty
  set is all year. A month outside the window costs `WEIGHTS["season"]` in
  `score`; only shorts and linen under `LINEN_MIN_LOW_F` are cut.
- **Warmth.** The morning low (6 to 9 am) and the afternoon high (noon to
  6 pm) from the cached forecast, or the month's Denver normals when there
  is none. Layers are chosen for the morning, the top for the afternoon,
  the bottom for the day's middle: Denver's swing is the reason to layer.
  Riding makes the morning `BIKE_CHILL` degrees colder.
  `target_sources` gives the temperature behind each slot's target.
- **Formality** per occasion is a range with a target (`OCCASION_FORMALITY`);
  an untagged formality passes the range, but untagged pieces (warmth or
  formality missing) are the last relaxation step (below).
- **Minimum pool.** A slot with fewer than `MIN_POOL` eligible pieces relaxes
  one rule at a time, in `RELAX_STEPS` order, and stops at three: lift the
  formality band a step each side, lift the shorts and linen cut, allow
  untagged pieces. A step that added a piece is recorded in
  `Candidates.relaxed`; a slot still under three is in `Candidates.short`.
  The laundry, bike and repeat rules and the fixed piece are never relaxed.
  `slot_pool` holds this for `candidates` and `slot_fallback` alike; its
  `min_pool` argument (default `MIN_POOL`) lets the capsule solver stop at one.
- **The funnel.** `RULES` is one ordered table (turned down, laundry, held,
  season, formality, tagged, bike, repeat) that `eligible`, `slot_pool`,
  `funnel` and `failed_rules` all read. `funnel` returns, per slot, the pieces
  left after each rule, the relaxed steps and the pool, so Today can say why a
  slot is short; `funnel_out` is its stored shape. `failed_rules` names the
  first rule each piece left out fails. The footnote's `fit` is the sum of the
  final pool sizes of the slots the owner did not fix.
- **Distinct tops.** `template` gives each outfit a top of its own while the
  pool has one; a pool under `OUTFITS` shares (`top_pool`).
- **Bike** rules out dress shoes, long coats and wide or cuffed bottoms
  (`BIKE_EXCLUDES`, matched on name and subtype).
- **Repeat rules.** A top worn within `repeat_top_days` days is out (worn
  Monday with N = 5 comes back on Sunday); an outfit whose top, bottom and
  shoes were worn together within `repeat_outfit_weeks` weeks is skipped.
- **Ranking** without a model: warmth distance, formality distance, rest
  since last worn and wears this month (`WEIGHTS`), capped at
  `CANDIDATES_PER_SLOT` per slot, ties broken by name then id.
- **The cull** (Review, at the end): five data flags, each with the
  sentence the deck shows (`flags_for`): not worn though in season and
  owned for `UNWORN_MIN_WEEKS` weeks of the last year (a garment bought
  mid-season is not "never worn"); rarely worn beside its category's
  peers; out of season for the next three months, only while a season
  turn is open; a condition word in the owner's note; and a duplicate
  cluster (more than `DUPLICATE_MAX` alike), keeping the most-worn. Then
  the suggested outcome (`suggest`), the deck's order (`deck`), the turn
  in force (`current_turn`), its Pack all (`turn_members`) and the packed
  garments due back (`due_back`).

Spec and plan: docs/planning/2026-11-09-outfit-design.md (PR C, task 12;
PR D, task 18).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import asdict, dataclass, field, replace
from datetime import date, timedelta
from typing import Any

import weather

SLOT_ORDER = ("outer", "mid", "top", "bottom", "shoes", "accessory")
CORE_SLOTS = ("top", "bottom", "shoes")
CANDIDATES_PER_SLOT = 12
OUTFITS = 3  # the lead and two alternatives

OCCASIONS = ("office", "wfh", "date", "weekend", "travel", "event")
# (lowest, highest, target) on the 1 (lounge) to 5 (business) scale.
OCCASION_FORMALITY = {
    "office": (2, 4, 3),
    "wfh": (1, 3, 2),
    "date": (2, 4, 3),
    "weekend": (1, 3, 2),
    "travel": (1, 3, 2),
    "event": (3, 5, 4),
}

# The tuning points of the ranking without a model.
# "season" equals one warmth step: a month the piece is not tagged for
# costs as much as a garment one step too warm or too cold, so a piece
# that suits the day in every other way still ranks above a worse fit.
WEIGHTS = {
    "warmth": 2.0,
    "formality": 1.0,
    "rest": 0.5,
    "wears": 0.3,
    "season": 2.0,
    "graphic": 4.0,
}
GRAPHIC_OCCASION = "office"  # where a graphic top costs WEIGHTS["graphic"]
# (at least this many °F, warmth), warmest first; colder than all of them
# asks `COLDEST_WARMTH`.
WARMTH_BANDS = ((80, 1), (68, 2), (55, 3), (40, 4))
COLDEST_WARMTH = 5
UNDER_COAT_DEGREES = 10  # the mid's morning reads this much warmer under a coat
LINEN_MIN_LOW_F = 50  # below this low, shorts and linen are out of the pool
MIN_POOL = 3  # a slot with fewer eligible pieces relaxes a rule, one at a time
# In the order tried; the plan body and the Today page use these names.
RELAX_STEPS = ("formality", "season", "untagged")
REST_CAP_DAYS = 28  # rest stops counting after four weeks
NEVER_WORN_REST = 4.0  # a garment never worn ranks as four weeks rested
SNOW_BOOT_BONUS = 3.0  # beats one warmth step

BIKE_CHILL = 5  # degrees: the morning ride's wind
SWING_LAYER = 20  # a swing this large wants a layer to take off
LAYER_RULES = (  # (morning below, layers)
    (35, ("outer", "mid")),
    (50, ("outer",)),
    (62, ("mid",)),
)
BIKE_EXCLUDES = {
    "shoes": ("oxford", "derby", "brogue", "loafer", "monk", "heel", "pump", "dress"),
    "bottom": ("wide", "flare", "cuff", "palazzo"),
    "outer": ("overcoat", "trench", "topcoat", "long coat"),
}
BIKE_MAX_SHOE_FORMALITY = 3

MORNING_HOURS = range(6, 10)
AFTERNOON_HOURS = range(12, 19)
# The window the wet/snow check reads, and the hours a day must cover to
# count as a forecast (#561).
WAKING_HOURS = range(7, 19)
STRIP_HOURS = (7, 9, 11, 13, 15, 18)  # the strip's six figures, 7a to 6p

# Denver's monthly normal low and high (°F), for a day with no forecast.
NORMALS = {
    1: (18, 45),
    2: (20, 46),
    3: (27, 54),
    4: (34, 61),
    5: (44, 71),
    6: (53, 82),
    7: (59, 89),
    8: (57, 87),
    9: (48, 79),
    10: (36, 65),
    11: (25, 52),
    12: (18, 44),
}


# --- the day ---------------------------------------------------------------


@dataclass(frozen=True)
class WeatherRead:
    """What the day asks of the clothes."""

    low: int  # the morning low
    high: int  # the afternoon high
    wet: bool
    snow: bool
    forecast: bool  # False: the month's normals stood in
    # True: the owner typed the temperatures (What-if, #564), no hours behind them
    typed: bool = False
    hours: tuple[tuple[str, int], ...] = ()  # (label, °F) for the strip

    @property
    def swing(self) -> int:
        return max(0, self.high - self.low)


def _local_hour(hour: weather.Hour) -> int:
    return hour.starts_at.astimezone(weather.DENVER_TZ).hour


def read_weather(hours: Iterable[weather.Hour], day: date) -> WeatherRead:
    """The morning low and afternoon high of Denver day `day`, from the
    cached hours, or the month's normals unless they cover every waking
    hour (#561): a day at the forecast's edge with a few evening hours is
    not a forecast."""
    today = [
        h for h in hours if h.starts_at.astimezone(weather.DENVER_TZ).date() == day
    ]
    covered = {_local_hour(h) for h in today}
    if not covered.issuperset(WAKING_HOURS):
        low, high = NORMALS[day.month]
        return WeatherRead(low, high, wet=False, snow=False, forecast=False)
    morning = [h.temp_f for h in today if _local_hour(h) in MORNING_HOURS]
    afternoon = [h.temp_f for h in today if _local_hour(h) in AFTERNOON_HOURS]
    low = min(morning or [h.temp_f for h in today])
    high = max(afternoon or [h.temp_f for h in today])
    waking = [h for h in today if _local_hour(h) in WAKING_HOURS]
    by_hour = {_local_hour(h): h.temp_f for h in today}
    return WeatherRead(
        low=low,
        high=max(high, low),
        wet=any(weather.is_wet(h) for h in waking),
        snow=any("snow" in (h.short or "").lower() for h in waking),
        forecast=True,
        hours=tuple(
            (weather.clock(at), by_hour[at]) for at in STRIP_HOURS if at in by_hour
        ),
    )


def _feel(temp: int) -> str:
    for below, word in ((32, "freezing"), (45, "cold"), (60, "cool"), (75, "mild")):
        if temp < below:
            return word
    return "warm" if temp < 85 else "hot"


def read_sentence(read: WeatherRead, bike: bool, month: str = "") -> str:
    """The strip's one sentence: "Cold ride in, mild ride home — layer for
    a 23° swing." """
    if not read.forecast and not read.typed:
        when = f"a typical {month} day" if month else "a typical day"
        return f"No forecast yet; dressed for {when}."
    start, end = ("ride in", "ride home") if bike else ("morning", "afternoon")
    low, high = _feel(read.low), _feel(read.high)
    text = f"{low.capitalize()} {start}, {high} {end}"
    if read.swing >= 15 and layer_slots(read, bike):
        text += f" — layer for a {read.swing}° swing"
    if read.snow:
        text += "; snow in the forecast"
    elif read.wet:
        text += "; rain likely"
    return text + "."


def warmth_for(temp_f: float) -> int:
    """The garment warmth (1 linen tee to 5 down parka) a temperature asks."""
    for at_least, warmth in WARMTH_BANDS:
        if temp_f >= at_least:
            return warmth
    return COLDEST_WARMTH


def layer_slots(read: WeatherRead, bike: bool) -> tuple[str, ...]:
    morning = read.low - (BIKE_CHILL if bike else 0)
    for below, layers in LAYER_RULES:
        if morning < below:
            return layers
    return ("mid",) if read.swing >= SWING_LAYER else ()


def target_sources(read: WeatherRead, bike: bool) -> dict[str, float]:
    """The temperature each slot's warmth target is read from."""
    morning = read.low - (BIKE_CHILL if bike else 0)
    layers = layer_slots(read, bike)
    return {
        "outer": morning,
        # Under a coat the mid works less hard.
        "mid": morning + (UNDER_COAT_DEGREES if "outer" in layers else 0),
        "top": read.high,
        "bottom": (read.low + read.high) / 2,
        "shoes": morning,
        "accessory": morning,
    }


def targets(read: WeatherRead, bike: bool) -> dict[str, int]:
    """The warmth each slot should be."""
    return {slot: warmth_for(temp) for slot, temp in target_sources(read, bike).items()}


# The morning low or afternoon high must move at least this far before a plan
# is asked again (#561). The layer and warmth lines sit 4 to 15 degrees apart,
# so without it a night-to-night forecast wobble of a degree or two across a
# line would re-plan most days.
MOVE_MIN_DEGREES = 5


def weather_moved(old: WeatherRead, new: WeatherRead, bike: bool) -> tuple[bool, str]:
    """Whether a plan made on read `old` no longer fits read `new` (#561): the
    low or high moved at least `MOVE_MIN_DEGREES`, and the layer slots differ
    or any slot's warmth target moved a full step. `why` says which, for the
    log; "" when it did not. A day that read a forecast and now reads normals
    has lost its data (a failed fetch), not changed its weather: that is never
    a move."""
    if old.forecast and not new.forecast:
        return False, ""
    if abs(weather_change(old, new)) < MOVE_MIN_DEGREES:
        return False, ""
    layers_then, layers_now = layer_slots(old, bike), layer_slots(new, bike)
    if layers_then != layers_now:
        return True, f"layers {'+'.join(layers_then) or 'none'} to " + (
            "+".join(layers_now) or "none"
        )
    then, now = targets(old, bike), targets(new, bike)
    for slot, warmth in then.items():
        if abs(now[slot] - warmth) >= 1:
            return True, f"warmth {slot} {warmth} to {now[slot]}"
    return False, ""


def weather_change(old: WeatherRead, new: WeatherRead) -> int:
    """The signed change in degrees from `old` to `new`: the larger, by size,
    of the low's change and the high's (negative: colder)."""
    low, high = new.low - old.low, new.high - old.high
    return low if abs(low) >= abs(high) else high


# --- the garments ----------------------------------------------------------


@dataclass(frozen=True)
class Piece:
    """An active garment as the planner sees it. `transient` is a garment
    from a photo (Match this), not owned and never stored."""

    id: str
    name: str
    category: str
    subtype: str | None = None
    primary_color: str | None = None
    color_name: str | None = None
    primary_hex: str | None = None
    secondary_hex: str | None = None
    pattern: str | None = None
    material: str | None = None
    warmth: int | None = None
    formality: int | None = None
    graphic: bool | None = None
    seasons: tuple[int, ...] = ()
    last_worn: date | None = None
    wears_30: int = 0
    transient: bool = False
    # In the wash (hamper stamp set, or derived from wears, #832): in no pool.
    in_hamper: bool = False


@dataclass(frozen=True)
class Request:
    """One plan's question."""

    day: date
    occasion: str
    bike: bool = False
    repeat_top_days: int = 5
    repeat_outfit_weeks: int = 3
    lock: str | None = None  # a garment id among the pieces
    extra: Piece | None = None  # the transient garment
    # Garment ids turned down for this day and occasion (#551): a hard
    # exclusion, never relaxed. The lock is the owner's newer choice and wins.
    excluded: frozenset[str] = frozenset()


@dataclass(frozen=True)
class Scored:
    piece: Piece
    score: float


@dataclass
class Candidates:
    """The filter's output: ranked candidates per slot, the slots the day
    needs, the fixed piece if any, and the footnote's counts."""

    slots: tuple[str, ...]
    by_slot: dict[str, list[Scored]]
    fixed: Piece | None = None
    active: int = 0
    fit: int = 0
    skipped_recent: int = 0
    targets: dict[str, int] = field(default_factory=dict[str, int])
    # slot -> the steps relaxed to fill it; absent means nothing relaxed.
    relaxed: dict[str, tuple[str, ...]] = field(
        default_factory=dict[str, tuple[str, ...]]
    )
    # slot -> its final pool size, for a slot still under MIN_POOL after
    # every step (a fixed slot is not listed).
    short: dict[str, int] = field(default_factory=dict[str, int])


@dataclass(frozen=True)
class Outfit:
    """An outfit: one piece per slot, in slot order."""

    pieces: tuple[tuple[str, Piece], ...]
    reason: str | None
    ranked_by: str  # "model" | "template"

    @property
    def key(self) -> frozenset[str]:
        return outfit_key(self.pieces)


def outfit_key(pieces: Iterable[tuple[str, Piece | str]]) -> frozenset[str]:
    """What makes two outfits the same: their top, bottom and shoes."""
    return frozenset(
        piece if isinstance(piece, str) else piece.id
        for slot, piece in pieces
        if slot in CORE_SLOTS
    )


def in_season(piece: Piece, month: int) -> bool:
    return not piece.seasons or month in piece.seasons


def formality_band(occasion: str, widen: int = 0) -> tuple[int, int]:
    """The occasion's lowest and highest formality, `widen` steps further
    each side (clamped to the 1 to 5 scale)."""
    low, high, _ = OCCASION_FORMALITY.get(occasion, (1, 5, 3))
    return max(low - widen, 1), min(high + widen, 5)


def fits_occasion(piece: Piece, occasion: str, widen: int = 0) -> bool:
    """Formality inside the occasion's band, `widen` steps further each
    side (clamped to the 1 to 5 scale)."""
    if piece.formality is None:
        return True
    low, high = formality_band(occasion, widen)
    return low <= piece.formality <= high


def is_tagged(piece: Piece) -> bool:
    """Warmth and formality both set. Empty seasons is not missing: it
    means all year."""
    return piece.warmth is not None and piece.formality is not None


def clearly_out_of_season(piece: Piece, read: WeatherRead) -> bool:
    """Shorts and linen when the day's low is under `LINEN_MIN_LOW_F`.
    The one season rule left as a cut; the rest is `score`. Whole words:
    "short sleeve" and "shortstop" are not shorts."""
    if read.low >= LINEN_MIN_LOW_F:
        return False
    text = f"{_words(piece)} {(piece.material or '').lower()}"
    return bool({"shorts", "linen"} & set(re.findall(r"[a-z0-9]+", text)))


def _season_applies(slot: str, request: Request, read: WeatherRead, held: bool) -> bool:
    return read.low < LINEN_MIN_LOW_F


def _repeat_applies(slot: str, request: Request, read: WeatherRead, held: bool) -> bool:
    return slot == "top"


# The one ordered rule table. `eligible`, `slot_pool` and `funnel` all read it,
# so the funnel's counts cannot drift from what the picker does. Each row is
# (key, applies, passes): `applies(slot, request, read, held_in_slot)` says
# whether the rule is in force for that slot, `passes(piece, request, read,
# held, lifted)` whether a piece clears it. The order is the funnel's: rules
# never relaxed first (turned down, laundry, held), then the relaxable cuts,
# then bike and repeat.
# Keys "season", "formality" and "tagged" are lifted by the `RELAX_STEPS`
# "season", "formality" (widen 1) and "untagged".
type RuleApplies = Callable[[str, Request, WeatherRead, bool], bool]
type RulePasses = Callable[
    [Piece, Request, WeatherRead, frozenset[str], frozenset[str]], bool
]

RULES: tuple[tuple[str, RuleApplies, RulePasses], ...] = (
    (
        "turned_down",
        lambda slot, request, read, held: True,
        lambda p, request, read, held, lifted: p.id not in request.excluded - held,
    ),
    (
        "laundry",
        lambda slot, request, read, held: True,
        lambda p, request, read, held, lifted: not p.in_hamper,
    ),
    (
        "held",
        lambda slot, request, read, held: held,
        lambda p, request, read, held, lifted: p.id not in held,
    ),
    (
        "season",
        _season_applies,
        lambda p, request, read, held, lifted: (
            "season" in lifted or not clearly_out_of_season(p, read)
        ),
    ),
    (
        "formality",
        lambda slot, request, read, held: True,
        lambda p, request, read, held, lifted: fits_occasion(
            p, request.occasion, 1 if "formality" in lifted else 0
        ),
    ),
    (
        "tagged",
        lambda slot, request, read, held: True,
        lambda p, request, read, held, lifted: "untagged" in lifted or is_tagged(p),
    ),
    (
        "bike",
        lambda slot, request, read, held: request.bike,
        lambda p, request, read, held, lifted: bike_ok(p),
    ),
    (
        "repeat",
        _repeat_applies,
        lambda p, request, read, held, lifted: (
            not worn_recently(p, request.day, request.repeat_top_days)
        ),
    ),
)
# What `eligible` checks; turned down, held and repeat belong to the slot's pool.
# Laundry is here so the footnote's recent-skip count leaves hamper pieces out.
ELIGIBLE_RULES = frozenset({"laundry", "season", "formality", "tagged", "bike"})


def eligible(
    piece: Piece,
    request: Request,
    read: WeatherRead,
    lifted: frozenset[str] = frozenset(),
) -> bool:
    """The rules every candidate passes, in `candidates` and `slot_fallback`
    alike (turned down and the repeat rule are applied by `slot_pool`). It is
    the conjunction of the `RULES` rows in `ELIGIBLE_RULES`. `lifted` holds
    the `RELAX_STEPS` already given up for a short slot: "season" lifts the
    shorts and linen cut, "formality" widens the band one step each side,
    "untagged" admits pieces missing warmth or formality. The laundry and
    bike rules are never lifted. A tagged season is a score, not a rule: see `score`."""
    return all(
        passes(piece, request, read, frozenset(), lifted)
        for key, applies, passes in RULES
        if key in ELIGIBLE_RULES and applies(piece.category, request, read, False)
    )


def _relax(
    pool: Callable[[frozenset[str]], list[Piece]],
    min_pool: int = MIN_POOL,
) -> tuple[list[Piece], tuple[str, ...], list[tuple[str, int]]]:
    """The pool, then `RELAX_STEPS` in order lifted cumulatively until it
    reaches `min_pool` (default `MIN_POOL`). Returns the final pool, the steps
    that added a piece and each such step's pool size."""
    lifted: frozenset[str] = frozenset()
    steps: list[tuple[str, int]] = []
    found = pool(lifted)
    for step in RELAX_STEPS:
        if len(found) >= min_pool:
            break
        lifted |= {step}
        wider = pool(lifted)
        if len(wider) > len(found):
            steps.append((step, len(wider)))
        found = wider
    return found, tuple(name for name, _ in steps), steps


def slot_pool(
    pieces: Sequence[Piece],
    slot: str,
    request: Request,
    read: WeatherRead,
    skip: str | None = None,
    min_pool: int = MIN_POOL,
) -> tuple[list[Piece], tuple[str, ...]]:
    """One slot's eligible pieces and the steps relaxed to reach `min_pool`
    (default `MIN_POOL`), in order. `min_pool=1` keeps a non-empty strict
    pool as is (no steps) and relaxes an empty one
    only until it holds a piece (the first relax step that adds one);
    the capsule solver uses it for its set-cover slots (#1143). Both
    `candidates` and `slot_fallback` come through here, so the Swap sheet
    cannot drift from the plan. A step is recorded only when it added a
    piece to the pool; a pool still under `min_pool` is the caller's to
    report (`Candidates.short`). The repeat rule, `skip` (the fixed piece)
    and `request.excluded` (pieces turned down) are never relaxed."""
    found, steps, _ = _relax(
        lambda lifted: _slot_pieces(
            pieces, slot, request, read, skip, frozenset(), lifted
        ),
        min_pool,
    )
    return found, steps


def _in_slot(pieces: Sequence[Piece], slot: str, skip: str | None) -> list[Piece]:
    """The saved pieces of one slot, less the fixed piece: the one definition
    `_slot_pieces` (the picker) and `funnel` (the counts) both start from. A
    transient garment is never a candidate; it is always the fixed piece."""
    return [
        p for p in pieces if p.category == slot and not p.transient and p.id != skip
    ]


def _slot_pieces(
    pieces: Sequence[Piece],
    slot: str,
    request: Request,
    read: WeatherRead,
    skip: str | None,
    held: frozenset[str],
    lifted: frozenset[str],
) -> list[Piece]:
    in_slot = any(p.category == slot and p.id in held for p in pieces)
    rules = [
        passes for _, applies, passes in RULES if applies(slot, request, read, in_slot)
    ]
    return [
        p
        for p in _in_slot(pieces, slot, skip)
        if all(passes(p, request, read, held, lifted) for passes in rules)
    ]


def _words(piece: Piece) -> str:
    return f"{piece.name} {piece.subtype or ''}".lower()


def bike_ok(piece: Piece) -> bool:
    if piece.category == "shoes" and (piece.formality or 0) > BIKE_MAX_SHOE_FORMALITY:
        return False
    words = _words(piece)
    return not any(word in words for word in BIKE_EXCLUDES.get(piece.category, ()))


def worn_recently(piece: Piece, day: date, top_days: int) -> bool:
    """A top worn within `top_days` days before `day`. Today's own wear is
    not recent: it is the outfit already on, not a repeat of one."""
    if piece.category != "top" or piece.last_worn is None:
        return False
    return 0 < (day - piece.last_worn).days <= top_days


def score(piece: Piece, target: int, occasion: str, day: date, snow: bool) -> float:
    warmth_off = 1 if piece.warmth is None else abs(piece.warmth - target)
    formality_target = OCCASION_FORMALITY.get(occasion, (1, 5, 3))[2]
    formality_off = (
        1 if piece.formality is None else abs(piece.formality - formality_target)
    )
    if piece.last_worn is None:
        rest = NEVER_WORN_REST
    else:
        rest = min(max((day - piece.last_worn).days, 0), REST_CAP_DAYS) / 7
    total = (
        -WEIGHTS["warmth"] * warmth_off
        - WEIGHTS["formality"] * formality_off
        + WEIGHTS["rest"] * rest
        - WEIGHTS["wears"] * piece.wears_30
    )
    if not in_season(piece, day.month):
        total -= WEIGHTS["season"]
    # A graphic tee is allowed at the office but rarely worn there (#550).
    if (
        occasion == GRAPHIC_OCCASION
        and piece.category == "top"
        and piece.graphic is True
    ):
        total -= WEIGHTS["graphic"]
    if snow and piece.category == "shoes" and "boot" in _words(piece):
        total += SNOW_BOOT_BONUS
    return round(total, 3)


def day_slots(
    request: Request, read: WeatherRead, pieces: Sequence[Piece]
) -> tuple[list[str], Piece | None]:
    """The day's slots in `SLOT_ORDER` and the fixed piece (the lock, else
    the transient garment), which adds its own slot when the day has none."""
    fixed = request.extra
    if request.lock is not None:
        fixed = next((p for p in pieces if p.id == request.lock), fixed)
    slots = list(layer_slots(read, request.bike)) + list(CORE_SLOTS)
    if fixed is not None and fixed.category not in slots:
        slots.append(fixed.category)
    return [slot for slot in SLOT_ORDER if slot in slots], fixed


def candidates(
    pieces: Sequence[Piece], request: Request, read: WeatherRead
) -> Candidates:
    """Every active piece through the filter, ranked per slot. `fit` is the
    sum of the final pool sizes of the slots the owner did not fix.

    The fixed piece (the lock, else the transient garment) passes every
    rule: it is the owner's choice. It fills its slot and is not listed."""
    slots, fixed = day_slots(request, read, pieces)
    goal = targets(read, request.bike)
    # The footnote's "recent" count: pieces that pass every rule but were
    # worn within the repeat window ("untagged" lifted, as it always was).
    skipped = sum(
        1
        for piece in pieces
        if (fixed is None or piece.id != fixed.id)
        and piece.id not in request.excluded
        and eligible(piece, request, read, frozenset({"untagged"}))
        and worn_recently(piece, request.day, request.repeat_top_days)
    )
    fit = 0
    by_slot: dict[str, list[Scored]] = {}
    relaxed: dict[str, tuple[str, ...]] = {}
    short: dict[str, int] = {}
    for slot in slots:
        kept, steps = slot_pool(
            pieces, slot, request, read, fixed.id if fixed else None
        )
        if fixed is not None and fixed.category == slot:
            steps = ()  # the owner's piece fills the slot: nothing to relax for
        elif len(kept) < MIN_POOL:
            short[slot] = len(kept)
        if not (fixed is not None and fixed.category == slot):
            fit += len(kept)
        if steps:
            relaxed[slot] = steps
        found = [
            Scored(
                p,
                score(p, goal[slot], request.occasion, request.day, read.snow),
            )
            for p in kept
        ]
        # Every tagged piece outranks every untagged one: an untagged filler
        # scores as one step off with no season penalty, which would beat a
        # poor tagged fit. Untagged pieces only fill the count.
        found.sort(
            key=lambda s: (
                not is_tagged(s.piece),
                -s.score,
                s.piece.name.lower(),
                s.piece.id,
            )
        )
        by_slot[slot] = found[:CANDIDATES_PER_SLOT]
    return Candidates(
        slots=tuple(slots),
        by_slot=by_slot,
        fixed=fixed,
        active=sum(1 for p in pieces if not p.transient),
        fit=fit,
        skipped_recent=skipped,
        targets={slot: goal[slot] for slot in slots},
        relaxed=relaxed,
        short=short,
    )


@dataclass(frozen=True)
class Stage:
    """One rule's cut: the pieces left after it and every rule before it.
    `low`, `high`, `below` and `days` carry the rule's numbers for the copy."""

    rule: str
    count: int
    low: int | None = None
    high: int | None = None
    below: int | None = None
    days: int | None = None


@dataclass(frozen=True)
class RelaxedStep:
    """A step lifted for a short slot and the pool it made. `low` and `high`
    are the widened formality band."""

    step: str
    count: int
    low: int | None = None
    high: int | None = None


@dataclass(frozen=True)
class SlotFunnel:
    """Why one slot has the pool it has. `fixed` is "lock" or "photo" for the
    slot the owner's piece fills (no stages, no pool, never short)."""

    total: int = 0
    stages: tuple[Stage, ...] = ()
    relaxed: tuple[RelaxedStep, ...] = ()
    pool: int = 0
    short: bool = False
    fixed: str | None = None


def _stage_numbers(key: str, request: Request, read: WeatherRead) -> dict[str, int]:
    low, high, _ = OCCASION_FORMALITY.get(request.occasion, (1, 5, 3))
    if key == "season":
        return {"low": read.low, "below": LINEN_MIN_LOW_F}
    if key == "formality":
        return {"low": low, "high": high}
    if key == "repeat":
        return {"days": request.repeat_top_days}
    return {}


def funnel(
    pieces: Sequence[Piece],
    request: Request,
    read: WeatherRead,
    held: frozenset[str] = frozenset(),
) -> dict[str, SlotFunnel]:
    """The day's slots (those of `candidates`), each with the count left after
    every `RULES` row in order, the relaxed steps and the pool. `held` is the
    part of `request.excluded` that came from later pinned days: it is its own
    stage, not "turned down". Pure, and the last stage is `slot_pool`'s strict
    pool. `request.excluded` should include `held`, as `make_plan` builds it."""
    slots, fixed = day_slots(request, read, pieces)
    out: dict[str, SlotFunnel] = {}
    for slot in slots:
        if fixed is not None and fixed.category == slot:
            kind = "lock" if request.lock is not None and fixed in pieces else "photo"
            out[slot] = SlotFunnel(fixed=kind)
            continue
        skip = fixed.id if fixed else None
        left = _in_slot(pieces, slot, skip)
        in_slot = any(p.id in held for p in left)
        stages: list[Stage] = []
        for key, applies, passes in RULES:
            if not applies(slot, request, read, in_slot):
                continue
            left = [p for p in left if passes(p, request, read, held, frozenset())]
            stages.append(Stage(key, len(left), **_stage_numbers(key, request, read)))
        found, _, steps = _relax(
            lambda lifted, slot=slot, skip=skip: _slot_pieces(
                pieces, slot, request, read, skip, held, lifted
            )
        )
        low, high = formality_band(request.occasion, 1)
        relaxed = tuple(
            RelaxedStep(
                step,
                count,
                **({"low": low, "high": high} if step == "formality" else {}),
            )
            for step, count in steps
        )
        out[slot] = SlotFunnel(
            total=len(_in_slot(pieces, slot, skip)),
            stages=tuple(stages),
            relaxed=relaxed,
            pool=len(found),
            short=len(found) < MIN_POOL,
        )
    return out


def funnel_out(found: dict[str, SlotFunnel]) -> dict[str, dict[str, Any]]:
    """The funnel as JSON-safe dicts. Lists keep the order (JSONB does not
    keep object key order); numbers a rule has no use for are left out."""

    def clean(item: Stage | RelaxedStep) -> dict[str, Any]:
        return {k: v for k, v in asdict(item).items() if v is not None}

    return {
        slot: {
            "total": f.total,
            "stages": [clean(st) for st in f.stages],
            "relaxed": [clean(r) for r in f.relaxed],
            "pool": f.pool,
            "short": f.short,
            "fixed": f.fixed,
        }
        for slot, f in found.items()
    }


def failed_rules(
    pieces: Sequence[Piece],
    request: Request,
    read: WeatherRead,
    found: Candidates,
) -> dict[str, dict[str, str]]:
    """For each slot of `found` the owner's piece does not fill, each piece
    left out of its pool and the key of the first `RULES` row it fails.
    Lifted are `RELAX_STEPS` up to the last one in `found.relaxed`: a later
    step was tried and added nothing, so its rule still stands. It takes no
    `held` set, so pieces held by later pinned days that are in
    `request.excluded` are reported as turned_down."""
    fixed = found.fixed
    out: dict[str, dict[str, str]] = {}
    for slot in found.slots:
        if fixed is not None and fixed.category == slot:
            continue
        steps = found.relaxed.get(slot)
        lifted = frozenset(
            RELAX_STEPS[: RELAX_STEPS.index(steps[-1]) + 1] if steps else ()
        )
        rules = [
            (key, passes)
            for key, applies, passes in RULES
            if applies(slot, request, read, False)
        ]
        failed: dict[str, str] = {}
        for piece in _in_slot(pieces, slot, fixed.id if fixed else None):
            for key, passes in rules:
                if not passes(piece, request, read, frozenset(), lifted):
                    failed[piece.id] = key
                    break
        out[slot] = failed
    return out


def slot_fallback(
    pieces: Sequence[Piece], slot: str, request: Request, read: WeatherRead
) -> list[Scored]:
    """Swap a piece for a slot the day does not need (a layer on a warm
    day): the pieces that pass the same rules as `candidates`, the repeat
    rule and the relaxation included, least worn first and capped the same way."""
    kept, _ = slot_pool(pieces, slot, request, read)
    return sorted(
        (Scored(p, 0.0) for p in kept),
        key=lambda s: (s.piece.wears_30, s.piece.name),
    )[:CANDIDATES_PER_SLOT]


@dataclass(frozen=True)
class ProjectedDay:
    """A day already planned in this run (the week engine): counted like a
    wear by the days after it, never stored as one."""

    day: date
    garment_ids: frozenset[str]
    outfit_key: frozenset[str]


Projection = Sequence[ProjectedDay]


def recent_keys(
    outfits: Iterable[tuple[date, Iterable[tuple[str, str]]]],
    request: Request,
    projected: Projection = (),
) -> set[frozenset[str]]:
    """The keys of outfits worn within `repeat_outfit_weeks` weeks before
    the day, from `(worn_on, [(slot, garment id)])`, plus the projected
    days' keys in the same window."""
    since = request.day - timedelta(weeks=request.repeat_outfit_weeks)
    keys = {
        outfit_key(slots)
        for worn_on, slots in outfits
        if since <= worn_on < request.day
    }
    keys |= {p.outfit_key for p in projected if since <= p.day < request.day}
    return keys


def with_projection(
    pieces: Iterable[Piece], projected: Projection, day: date, window_days: int
) -> list[Piece]:
    """`pieces` with each projected day before `day` counted as a wear: it
    moves `last_worn` up and adds to `wears_30` inside the window."""
    before = [p for p in projected if p.day < day]
    since = day - timedelta(days=window_days)
    out: list[Piece] = []
    for piece in pieces:
        days = [p.day for p in before if piece.id in p.garment_ids]
        if days:
            piece = replace(
                piece,
                last_worn=max([d for d in (piece.last_worn, *days) if d]),
                wears_30=piece.wears_30 + sum(1 for d in days if d > since),
            )
        out.append(piece)
    return out


def fixed_reason(fixed: Piece | None) -> str | None:
    """How the reason opens when a piece was fixed by the owner."""
    if fixed is None:
        return None
    if fixed.transient:
        return f"Built around the {fixed.name} from your photo."
    return f"You locked the {fixed.name}."


def assemble(
    chosen: dict[str, Piece], found: Candidates, reason: str | None, ranked_by: str
) -> Outfit:
    """An outfit from a slot -> piece choice, the fixed piece in its slot."""
    if found.fixed is not None:
        chosen = {**chosen, found.fixed.category: found.fixed}
    return Outfit(
        pieces=tuple((slot, chosen[slot]) for slot in found.slots if slot in chosen),
        reason=reason,
        ranked_by=ranked_by,
    )


def template(
    found: Candidates,
    recent: AbstractSet[frozenset[str]] = frozenset(),
    count: int = OUTFITS,
) -> list[Outfit]:
    """The deterministic outfits: the k-th candidate in every slot, for k =
    0, 1, 2…, skipping repeats of a recent outfit and of each other. When
    every combination is a repeat, the lead is the best one anyway: a plan
    always has a lead while there is anything to wear."""
    depth = max((len(c) for c in found.by_slot.values()), default=0)
    reason = fixed_reason(found.fixed)

    def nth(k: int) -> Outfit:
        chosen = {
            slot: found.by_slot[slot][min(k, len(found.by_slot[slot]) - 1)].piece
            for slot in found.slots
            if found.by_slot.get(slot)
        }
        return assemble(chosen, found, reason, "template")

    outfits: list[Outfit] = []
    seen: set[frozenset[str]] = set()
    used_tops: set[str] = set()
    # Tops first: the first pass gives each outfit a top of its own (outfit k
    # takes the k-th top while one is left); the second fills any gap, so a
    # short pool shares its tops and a plan still has `count` outfits.
    for distinct in (True, False):
        for k in range(depth):
            outfit = nth(k)
            top = dict(outfit.pieces).get("top")
            if not outfit.pieces or outfit.key in seen or outfit.key in recent:
                continue
            if distinct and top is not None and top.id in used_tops:
                continue
            seen.add(outfit.key)
            outfits.append(outfit)
            if top is not None:
                used_tops.add(top.id)
            if len(outfits) == count:
                break
        if len(outfits) == count:
            break
    if not outfits and depth:
        outfits.append(nth(0))
    if not outfits and found.fixed is not None:
        outfits.append(assemble({}, found, reason, "template"))
    return outfits


def top_pool(found: Candidates) -> int:
    """How many tops the plan chose from; zero when a top is fixed (the
    owner's piece is every outfit's top) or none fit."""
    if found.fixed is not None and found.fixed.category == "top":
        return 0
    return len(found.by_slot.get("top", ()))


def qualifier(piece: Piece, slot: str, day: date, bike: bool) -> str:
    """A tile's one short qualifier."""
    if piece.transient:
        return "not owned"
    if bike and slot in ("shoes", "bottom"):
        return "bike-safe"
    if slot in ("outer", "mid") and piece.warmth is not None:
        return f"warmth {piece.warmth}"
    if piece.last_worn is None:
        return "not worn yet"
    days = (day - piece.last_worn).days
    if days == 0:
        return "worn today"
    if days == 1:
        return "worn yesterday"
    return f"worn {piece.last_worn.day} {piece.last_worn:%b}"


# --- the cull (Review) -----------------------------------------------------
#
# Deterministic flags first, each with the sentence the deck shows, so the
# decision stays the owner's; the model's opinion (closet/opinion.py) is a
# second pass over what is flagged here and never a flag of its own.

YEAR_DAYS = 365
UNWORN_MIN_WEEKS = 8  # in season and owned this long before "never worn"
RARE_MAX_WEARS = 2
RARE_PEER_MIN = 6.0  # peers must average at least this many wears...
RARE_PEER_RATIO = 3.0  # ...and at least this many times this piece's
PACK_AHEAD_MONTHS = 3  # out of season for the next three months
DUPLICATE_MAX = 3  # more than this many alike is a cluster
CONDITION_WORDS = (
    "pilled",
    "pilling",
    "stain",
    "stretched",
    "torn",
    "tear",
    "hole",
    "frayed",
    "faded",
    "ripped",
    "shrunk",
    "worn out",
    "worn-out",
    "missing button",
    "broken zip",
)
MAX_NOTE_QUOTE = 80

# The flags in the order the deck lists them and ranks by.
FLAG_ORDER = ("unworn", "condition", "rare", "duplicate", "out_of_season")
CATEGORY_PLURAL = {
    "top": "tops",
    "mid": "mid layers",
    "outer": "outer layers",
    "bottom": "bottoms",
    "shoes": "pairs of shoes",
    "accessory": "accessories",
}
MONTH_NAMES = (
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
)


@dataclass(frozen=True)
class Held:
    """A garment as the review sees it: what it is, since when it is owned
    (`acquired_on`, else the upload), and its wears in the last year."""

    id: str
    name: str
    category: str | None
    status: str  # GarmentStatus value
    primary_color: str | None = None
    formality: int | None = None
    seasons: tuple[int, ...] = ()
    notes: str | None = None
    owned_since: date | None = None
    wears_12mo: int = 0
    last_worn: date | None = None
    back_on: date | None = None


@dataclass(frozen=True)
class Flag:
    kind: str  # one of FLAG_ORDER
    sentence: str


@dataclass(frozen=True)
class Flagged:
    """One deck card: the flags, the suggested outcome and the month a
    Pack away would prefill (the first of it)."""

    held: Held
    flags: tuple[Flag, ...]
    suggested: str  # "keep" | "pack" | "sell" | "donate"
    back_on: date


@dataclass(frozen=True)
class Turn:
    """The season turn in force: the latest turn date on or before today."""

    name: str  # "spring" | "autumn"
    on: date


def _months_after(day: date, count: int) -> list[int]:
    return [(day.month - 1 + step) % 12 + 1 for step in range(count)]


def _first_of(month: int, after: date) -> date:
    """The first of `month` strictly after `after`'s month."""
    year = after.year if month > after.month else after.year + 1
    return date(year, month, 1)


def season_window(seasons: Iterable[int]) -> str:
    """Months as runs: "October to March", "all year" when empty."""
    months = sorted(set(seasons))
    if not months or len(months) == 12:
        return "all year"
    # Start the run after a gap, so a window across the new year reads whole.
    start = next(m for m in months if (m - 2) % 12 + 1 not in months)
    run = [(start - 1 + step) % 12 + 1 for step in range(12)]
    run = [m for m in run if m in months]
    if len(run) == 1:
        return MONTH_NAMES[run[0] - 1]
    return f"{MONTH_NAMES[run[0] - 1]} to {MONTH_NAMES[run[-1] - 1]}"


def weeks_in_season(held: Held, day: date) -> int:
    """Whole weeks of the last year in which the garment was both owned and
    in its season window: a piece bought in August has had no winter."""
    start = day - timedelta(days=YEAR_DAYS - 1)
    if held.owned_since and held.owned_since > start:
        start = held.owned_since
    days = 0
    current = start
    while current <= day:
        if not held.seasons or current.month in held.seasons:
            days += 1
        current += timedelta(days=1)
    return days // 7


def out_of_season(held: Held, day: date) -> bool:
    """Its window is closed for this month and the next two."""
    if not held.seasons:
        return False
    return not any(m in held.seasons for m in _months_after(day, PACK_AHEAD_MONTHS))


def bring_back(held: Held, day: date) -> date:
    """The first of the next month its window opens; three months on for a
    garment worn all year (Pack away still asks)."""
    if held.seasons:
        for month in _months_after(day, 13)[1:]:
            if month in held.seasons:
                return _first_of(month, day)
    month = (day.month - 1 + PACK_AHEAD_MONTHS) % 12 + 1
    return _first_of(month, day)


def _condition(notes: str | None) -> str | None:
    text = " ".join((notes or "").split())
    lower = text.lower()
    if not any(word in lower for word in CONDITION_WORDS):
        return None
    quote = text if len(text) <= MAX_NOTE_QUOTE else text[: MAX_NOTE_QUOTE - 1] + "…"
    return f"Your note says “{quote}”."


def _times(count: int) -> str:
    return {1: "once", 2: "twice"}.get(count, f"{count} times")


def duplicate_key(
    category: str | None, primary_color: str | None, formality: int | None
) -> tuple[str, str, int] | None:
    """What makes two pieces alike for the cull and the fit check: category,
    colour (stripped, lower-cased) and formality. None when any is missing; a
    whitespace-only colour is missing."""
    colour = (primary_color or "").strip().lower()
    if not category or not colour or formality is None:
        return None
    return (category, colour, formality)


def duplicate_clusters(pieces: Sequence[Held]) -> list[list[Held]]:
    """Active garments sharing category, colour and formality, more than
    `DUPLICATE_MAX` of them, each most-worn first (the one to keep)."""
    groups: dict[tuple[str, str, int], list[Held]] = {}
    for held in pieces:
        if held.status != "active":
            continue
        key = duplicate_key(held.category, held.primary_color, held.formality)
        if key is not None:
            groups.setdefault(key, []).append(held)

    def most_worn(held: Held) -> tuple[int, int, str]:
        return (-held.wears_12mo, -(held.last_worn or date.min).toordinal(), held.id)

    return [
        sorted(group, key=most_worn)
        for group in groups.values()
        if len(group) > DUPLICATE_MAX
    ]


def flags_for(
    pieces: Sequence[Held], day: date, turn_open: bool = False
) -> dict[str, list[Flag]]:
    """Every active garment's flags by id, in `FLAG_ORDER`. Out of season
    counts only while a season turn is open: twice a year, not every day."""
    active = [h for h in pieces if h.status == "active" and h.category]
    weeks = {h.id: weeks_in_season(h, day) for h in active}
    seasoned = [h for h in active if weeks[h.id] >= UNWORN_MIN_WEEKS]
    found: dict[str, dict[str, Flag]] = {h.id: {} for h in active}

    for held in seasoned:
        if held.wears_12mo == 0:
            found[held.id]["unworn"] = Flag(
                "unworn",
                f"Not worn in the last twelve months, though it was in season "
                f"for {weeks[held.id]} weeks of them.",
            )
            continue
        if held.wears_12mo > RARE_MAX_WEARS:
            continue
        peers = [p for p in seasoned if p.category == held.category and p is not held]
        if not peers:
            continue
        average = sum(p.wears_12mo for p in peers) / len(peers)
        if average >= RARE_PEER_MIN and average >= RARE_PEER_RATIO * held.wears_12mo:
            plural = CATEGORY_PLURAL.get(held.category or "", "pieces")
            found[held.id]["rare"] = Flag(
                "rare",
                f"Worn {_times(held.wears_12mo)} in twelve months; your other "
                f"{plural} averaged {round(average)}.",
            )

    for held in active:
        sentence = _condition(held.notes)
        if sentence:
            found[held.id]["condition"] = Flag("condition", sentence)
        if turn_open and out_of_season(held, day):
            back = bring_back(held, day)
            found[held.id]["out_of_season"] = Flag(
                "out_of_season",
                f"Out of season until {MONTH_NAMES[back.month - 1]}: it is "
                f"worn {season_window(held.seasons)}.",
            )

    for cluster in duplicate_clusters(active):
        keep = cluster[0]
        plural = CATEGORY_PLURAL.get(keep.category or "", "pieces")
        colour = (keep.primary_color or "").strip().lower()
        for held in cluster[1:]:
            found[held.id]["duplicate"] = Flag(
                "duplicate",
                f"One of {len(cluster)} {colour} {plural} at formality "
                f"{keep.formality}; you wear the {keep.name} most.",
            )

    return {
        key: [flags[kind] for kind in FLAG_ORDER if kind in flags]
        for key, flags in found.items()
        if flags
    }


def suggest(flags: Sequence[Flag]) -> str:
    """The outcome the deck highlights. A stained or never-worn piece goes;
    an out-of-season piece alone is packed."""
    kinds = {flag.kind for flag in flags}
    if "condition" in kinds:
        return "donate"
    if "unworn" in kinds:
        return "sell"
    if kinds & {"rare", "duplicate"}:
        return "donate"
    if "out_of_season" in kinds:
        return "pack"
    return "keep"


def deck(
    pieces: Sequence[Held],
    day: date,
    turn_open: bool = False,
    kept_since: Iterable[str] = (),
) -> list[Flagged]:
    """The review deck: flagged active garments, most flags first, then by
    the strongest flag, then name. A garment kept since the current turn is
    left out until the next one."""
    skip = set(kept_since)
    flagged = flags_for(pieces, day, turn_open)
    cards = [
        Flagged(
            held=held,
            flags=tuple(flagged[held.id]),
            suggested=suggest(flagged[held.id]),
            back_on=bring_back(held, day),
        )
        for held in pieces
        if held.id in flagged and held.id not in skip
    ]
    cards.sort(
        key=lambda card: (
            -len(card.flags),
            FLAG_ORDER.index(card.flags[0].kind),
            card.held.name.lower(),
            card.held.id,
        )
    )
    return cards


def _turn_date(text: str, year: int) -> date:
    month, day = (int(part) for part in text.split("-"))
    return date(year, month, day)


def current_turn(day: date, spring: str, autumn: str) -> Turn:
    """The latest turn date on or before `day` ("MM-DD" each)."""
    options = [
        Turn("spring", _turn_date(spring, day.year)),
        Turn("autumn", _turn_date(autumn, day.year)),
        Turn("autumn", _turn_date(autumn, day.year - 1)),
    ]
    return max((t for t in options if t.on <= day), key=lambda t: t.on)


def next_turn(day: date, spring: str, autumn: str) -> Turn:
    """The first turn date after `day`."""
    options = [
        Turn("spring", _turn_date(spring, day.year)),
        Turn("autumn", _turn_date(autumn, day.year)),
        Turn("spring", _turn_date(spring, day.year + 1)),
    ]
    return min((t for t in options if t.on > day), key=lambda t: t.on)


def roughly(on: date) -> str:
    """ "late April": the empty deck's next turn."""
    part = "early" if on.day <= 10 else "mid" if on.day <= 20 else "late"
    return f"{part} {MONTH_NAMES[on.month - 1]}"


def turn_members(pieces: Sequence[Held], day: date) -> list[Held]:
    """The season turn's Pack all: active garments out of season now."""
    return [h for h in pieces if h.status == "active" and out_of_season(h, day)]


def due_back(pieces: Sequence[Held], day: date) -> list[Held]:
    """Packed garments whose bring-back month has come."""
    return [
        h
        for h in pieces
        if h.status == "packed" and h.back_on is not None and h.back_on <= day
    ]
