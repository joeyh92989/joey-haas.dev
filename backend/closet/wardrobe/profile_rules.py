"""The profile: `apply_profile_fields` and its validators, `profile_out`,
`profile_page`, `load_profile` and the rank-images switch. No route.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from closet.wardrobe.base import (
    COLORING_KEYS,
    DEFAULT_PLAN_BUDGET,
    DEFAULT_PLAN_DAY,
    DEFAULT_TAG_BUDGET,
    DEFAULT_WEEK,
    MAX_SIZE,
    MAX_WORD,
    MAX_WORDS,
    OCCASIONS,
    PLAN_BUDGET_MAX,
    TAG_BUDGET_MAX,
    TURN,
    WEARS_BEFORE_WASH_MAX,
)
from closet.wardrobe.schemas import ProfileFields
from closet.wardrobe.validation import clean, unprocessable
from models import (
    ClosetProfile,
    ClosetSetting,
    GarmentCategory,
)


def _words(values: list[str], label: str) -> list[str]:
    cleaned = []
    for value in values:
        word = clean(value)
        if word is None:
            continue
        if len(word) > MAX_WORD:
            raise unprocessable(f"{label} are at most {MAX_WORD} characters each")
        if word.lower() not in {w.lower() for w in cleaned}:
            cleaned.append(word)
    if len(cleaned) > MAX_WORDS:
        raise unprocessable(f"Keep {label.lower()} to {MAX_WORDS} or fewer")
    return cleaned


def _keyed(values: dict[str, str], allowed: tuple[str, ...], label: str) -> dict:
    unknown = sorted(set(values) - set(allowed))
    if unknown:
        raise unprocessable(
            f"{label} are kept for {', '.join(allowed)}; not {', '.join(unknown)}"
        )
    out = {}
    for key in allowed:
        value = clean(values.get(key))
        if value is None:
            continue
        if len(value) > MAX_SIZE:
            raise unprocessable(f"{label} are at most {MAX_SIZE} characters each")
        out[key] = value
    return out


def _thresholds(values: dict[str, Any], allowed: tuple[str, ...]) -> dict[str, int]:
    """Wears before a wash by category: whole numbers 1..30 (a JSON integer,
    not a boolean, float or string); null leaves the category with no
    threshold, as does a missing key."""
    unknown = sorted(set(values) - set(allowed))
    if unknown:
        raise unprocessable(
            f"Wears before a wash are kept for {', '.join(allowed)}; "
            f"not {', '.join(unknown)}"
        )
    out = {}
    for key in allowed:
        value = values.get(key)
        if value is None:
            continue
        if type(value) is not int or not 1 <= value <= WEARS_BEFORE_WASH_MAX:
            raise unprocessable(
                f"Wears before a wash for {key} is a whole number "
                f"from 1 to {WEARS_BEFORE_WASH_MAX}, or blank"
            )
        out[key] = value
    return out


def _turn(value: str, label: str) -> str:
    try:
        if not TURN.match(value):
            raise ValueError
        # A year with no 29 February: a turn date has to exist every year.
        date.fromisoformat(f"2025-{value}")
    except ValueError:
        raise unprocessable(
            f"The {label} turn is a month and day, like 04-25"
        ) from None
    return value


def _bounded(value: int, low: int, high: int, label: str) -> int:
    if value < low or value > high:
        raise unprocessable(f"{label} is between {low} and {high}")
    return value


def apply_profile_fields(row: ClosetProfile, fields: ProfileFields) -> None:
    given = fields.model_fields_set
    categories = tuple(category.value for category in GarmentCategory)
    if "sizes" in given:
        row.sizes = _keyed(fields.sizes or {}, categories, "Sizes")
    if "wears_before_wash" in given:
        row.wears_before_wash = _thresholds(fields.wears_before_wash or {}, categories)
    if "coloring" in given:
        row.coloring = _keyed(fields.coloring or {}, COLORING_KEYS, "Colouring words")
    if "build_fit" in given:
        row.build_fit = clean(fields.build_fit)
    if "style_words" in given:
        row.style_words = _words(fields.style_words or [], "Style words")
    if "dislikes" in given:
        row.dislikes = _words(fields.dislikes or [], "Dislikes")
    if "weekly_occasions" in given:
        week = fields.weekly_occasions or []
        if len(week) != 7 or any(day not in OCCASIONS for day in week):
            raise unprocessable(
                "The week is seven occasions, Monday first, each one of "
                + ", ".join(OCCASIONS)
            )
        row.weekly_occasions = list(week)
    if "weekly_bike" in given:
        bike = fields.weekly_bike or []
        if len(bike) != 7:
            raise unprocessable("The bike week is seven days, Monday first")
        row.weekly_bike = list(bike)
    if "spring_turn" in given:
        row.spring_turn = _turn(fields.spring_turn or "", "spring")
    if "autumn_turn" in given:
        row.autumn_turn = _turn(fields.autumn_turn or "", "autumn")
    if "repeat_top_days" in given:
        row.repeat_top_days = _bounded(
            _required(fields.repeat_top_days), 1, 30, "Days before a top repeats"
        )
    if "repeat_outfit_weeks" in given:
        row.repeat_outfit_weeks = _bounded(
            _required(fields.repeat_outfit_weeks),
            1,
            12,
            "Weeks before an outfit repeats",
        )
    if "tag_budget" in given:
        row.tag_budget = _bounded(
            _required(fields.tag_budget), 0, TAG_BUDGET_MAX, "The tagging budget"
        )
    if "plan_budget" in given:
        row.plan_budget = _bounded(
            _required(fields.plan_budget), 0, PLAN_BUDGET_MAX, "The plan budget"
        )
    if "plan_day" in given:
        row.plan_day = _bounded(
            _required(fields.plan_day), 0, 6, "The day the week starts on"
        )


def _required(value: int | None) -> int:
    if value is None:
        raise unprocessable("A number is needed here")
    return value


def rank_images_enabled(setting: ClosetSetting | None) -> bool:
    """`closet_settings["rank.images"]` (`{"enabled": bool}`): on only for the
    JSON boolean true (not 1, "true" or a missing key). The one reader, for
    the plan and for the profile page."""
    return (
        setting is not None
        and isinstance(setting.value, dict)
        and setting.value.get("enabled") is True
    )


def profile_out(row: ClosetProfile | None) -> dict[str, Any]:
    """The profile as the planners read it; the defaults before the first
    save, and the default week while none is stored. No `rank_images`: that
    switch lives in `closet_settings`, so only `profile_page` carries it."""
    row = row or ClosetProfile(
        id=1,
        sizes={},
        coloring={},
        style_words=[],
        dislikes=[],
        weekly_occasions=[],
        weekly_bike=[],
        spring_turn="04-25",
        autumn_turn="10-25",
        repeat_top_days=5,
        repeat_outfit_weeks=3,
        tag_budget=DEFAULT_TAG_BUDGET,
        plan_budget=DEFAULT_PLAN_BUDGET,
        plan_day=DEFAULT_PLAN_DAY,
        wears_before_wash={},
    )
    return {
        "sizes": dict(row.sizes or {}),
        "coloring": dict(row.coloring or {}),
        "build_fit": row.build_fit,
        "style_words": list(row.style_words or []),
        "dislikes": list(row.dislikes or []),
        "weekly_occasions": list(row.weekly_occasions or DEFAULT_WEEK),
        "weekly_bike": list(row.weekly_bike or [False] * 7),
        "spring_turn": row.spring_turn,
        "autumn_turn": row.autumn_turn,
        "repeat_top_days": row.repeat_top_days,
        "repeat_outfit_weeks": row.repeat_outfit_weeks,
        "tag_budget": row.tag_budget,
        "plan_budget": row.plan_budget,
        "plan_day": row.plan_day,
        "wears_before_wash": dict(row.wears_before_wash or {}),
        "occasions": list(OCCASIONS),
    }


def profile_page(row: ClosetProfile | None, *, rank_images: bool) -> dict[str, Any]:
    """`profile_out` plus the photo-ranking switch: what `GET` and `PATCH
    /profile` return. The one place the key is added, so a planner's profile
    dict can never carry a switch it did not read."""
    return {**profile_out(row), "rank_images": rank_images}


async def load_profile(session: AsyncSession) -> ClosetProfile | None:
    return await session.get(ClosetProfile, 1)
