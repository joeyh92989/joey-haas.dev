"""The closet's week snapshot (#982): everything the week planner reads for a
run of days, loaded in at most eight statements.

`make_week` used to read the closet again at every day's step (the pieces, the
wears, the feedback, the hours, the outfits, the overrides, the plan rows). That
is about 17-19 statements a day (19 for a one-day run, 122 for seven), each a
network hop on Neon. `load_snapshot` reads each of those once
for `first..last`, and the derivations below answer the per-day questions in
memory. Each derivation returns what the loader it replaces returns, and
`tests/test_closet_snapshot.py` pins that for every day of a 14-day range
against the real loaders on a real database.

1. the profile row;
2. every garment, with a has-photo flag;
3. `wears` grouped by garment (the last wear before the range, the wears since
   the last wash, the dates in the history window);
4. feedback in force over the range, joined to active garments;
5. the latest gridpoint's hours over the range;
6. outfits with their garments over the history window;
7. day overrides over the look-back and the range;
8. plan rows over the look-back, the range and the look-ahead (every key).

The snapshot is the run's view: a wear or feedback written by another request
during the run is not seen by its later days. The plan rows are the one thing a
run changes, and the caller keeps them current with `set_plan` and `drop_plan`.
Not-this reasons are not loaded: they feed only the model prompt, and the
snapshot path never calls the model.

A derivation asked for a day or range outside `first..last` raises
`ValueError` rather than answering from rows that were never loaded.

This is a data-access module, not a pure one, so it stays off the purity list:
it runs SQL and imports `closet.wardrobe`. It must not import
`closet.today`, which imports it.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from sqlalchemy import exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from closet import domain as closet
from closet.wardrobe.base import LAUNDRY_STATUSES
from closet.wardrobe.profile_rules import profile_out
from closet.wardrobe.wash import dirty_from
from models import (
    ClosetDayOverride,
    ClosetProfile,
    Garment,
    GarmentCategory,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentImage,
    GarmentStatus,
    Outfit,
    OutfitGarment,
    OutfitPlan,
    OutfitPlanState,
    Wear,
    WeatherHour,
)
from weather import Hour, day_window

# `closet.today.base` owns these; a test holds the copies equal, since this
# module cannot import it.
WEARS_WINDOW_DAYS = 30
WEEK_LOOKBACK_MAX = 28

PlanKey = tuple[date, str, bool]


def window_of(profile: dict[str, Any]) -> int:
    """The repeat window in days the week engine looks back and ahead over:
    the same rule as `closet.today.base._window`."""
    return min(
        max(profile["repeat_top_days"], profile["repeat_outfit_weeks"] * 7),
        WEEK_LOOKBACK_MAX,
    )


@dataclass(frozen=True)
class WornOutfit:
    """One outfit row with its garments as `(slot, garment id)`."""

    id: uuid.UUID
    worn_on: date
    occasion: str
    bike: bool
    not_this: str | None
    slots: tuple[tuple[str, str], ...]


@dataclass
class ClosetSnapshot:
    """What the week planner reads for the days `first..last`.

    `window` and `history_since` come from the profile. Every derivation
    raises `ValueError` for a day or range outside what was loaded, since an
    empty answer there would look like "nothing happened".
    """

    first: date
    last: date
    window: int
    history_since: date
    profile_row: ClosetProfile | None
    profile: dict[str, Any]
    garments: dict[uuid.UUID, Garment]
    photos: set[uuid.UUID]
    # Each photo's cutout state (#852), so tiles can point at a ready cutout.
    cutouts: dict[uuid.UUID, str] = field(default_factory=dict)
    # Per garment: the last wear on or before `first - WEARS_WINDOW_DAYS`, the
    # wears since the last wash, and the wear dates in `history_since..last`.
    wear_before: dict[uuid.UUID, date] = field(default_factory=dict)
    wear_since_wash: dict[uuid.UUID, int] = field(default_factory=dict)
    wear_dates: dict[uuid.UUID, list[date]] = field(default_factory=dict)
    feedback: list[tuple[GarmentFeedback, str]] = field(default_factory=list)
    hours: list[Hour] = field(default_factory=list)
    outfits: list[WornOutfit] = field(default_factory=list)
    overrides: dict[date, ClosetDayOverride] = field(default_factory=dict)
    plans: dict[PlanKey, OutfitPlan] = field(default_factory=dict)

    # --- range checks ------------------------------------------------------

    def _in_range(self, day: date) -> None:
        if not self.first <= day <= self.last:
            raise ValueError(f"{day} is outside the snapshot {self.first}..{self.last}")

    def _in_history(self, since: date, until: date) -> None:
        if since < self.history_since or until > self.last:
            raise ValueError(
                f"{since}..{until} is outside the snapshot's history "
                f"{self.history_since}..{self.last}"
            )

    # --- the garments ------------------------------------------------------

    def rows(self) -> dict[uuid.UUID, Garment]:
        """The active, categorised garments, as `load_pieces` reads them."""
        return {
            gid: g
            for gid, g in self.garments.items()
            if g.status == GarmentStatus.ACTIVE and g.category is not None
        }

    def wear_stats(self, day: date) -> dict[uuid.UUID, tuple[date, int]]:
        """`{id: (last worn on or before day, wears in (day - 30, day])}` for
        the active, categorised garments with a wear on or before `day`: the
        `by_id` dict of `load_pieces`."""
        self._in_range(day)
        since = day - timedelta(days=WEARS_WINDOW_DAYS)
        out: dict[uuid.UUID, tuple[date, int]] = {}
        for gid in self.rows():
            dates = self.wear_dates.get(gid, [])
            upto = [d for d in dates if d <= day]
            before = self.wear_before.get(gid)
            if before is not None:
                upto.append(before)
            if not upto:
                continue
            out[gid] = (max(upto), sum(1 for d in dates if since < d <= day))
        return out

    def dirty_ids(self) -> set[uuid.UUID]:
        """The garments whose wears since the last wash reached the category's
        threshold: `derived_dirty` over every garment, in Python."""
        thresholds = (
            self.profile_row.wears_before_wash if self.profile_row else None
        ) or {}
        state: dict[uuid.UUID, tuple[int, int]] = {}
        for gid, g in self.garments.items():
            if (
                g.category is not None
                and g.status in LAUNDRY_STATUSES
                and g.category.value in thresholds
            ):
                state[gid] = (
                    self.wear_since_wash.get(gid, 0),
                    thresholds[g.category.value],
                )
        return dirty_from(state)

    def active_ids(self, ids: Iterable[uuid.UUID]) -> set[uuid.UUID]:
        """The subset of `ids` that are active garments (a category is not
        required)."""
        return {
            i
            for i in ids
            if (g := self.garments.get(i)) is not None
            and g.status == GarmentStatus.ACTIVE
        }

    def categories(
        self, ids: Iterable[uuid.UUID]
    ) -> list[tuple[uuid.UUID, GarmentCategory]]:
        """`(id, category)` for each distinct id that names a garment with a
        category; a deleted or uncategorised one is dropped."""
        out: list[tuple[uuid.UUID, GarmentCategory]] = []
        for i in dict.fromkeys(ids):
            g = self.garments.get(i)
            if g is not None and g.category is not None:
                out.append((i, g.category))
        return out

    # --- feedback and weather ----------------------------------------------

    def feedback_for(
        self, day: date, occasion: str | None = None
    ) -> list[tuple[GarmentFeedback, str]]:
        """`feedback_in_force`: the rows for `day` and the `never_for_occasion`
        rows (for `occasion`, or every occasion when None), newest first."""
        self._in_range(day)
        return [
            (row, label)
            for row, label in self.feedback
            if row.day == day
            or (
                row.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION
                and (occasion is None or row.occasion == occasion)
            )
        ]

    def hours_for(self, day: date) -> list[Hour]:
        """`weather.hours_for_day`: the hours of the Denver day, in time order."""
        self._in_range(day)
        start, end = day_window(day)
        return [h for h in self.hours if start <= h.starts_at < end]

    # --- outfits and wears -------------------------------------------------

    def worn_outfits(
        self, since: date, until: date
    ) -> list[tuple[date, list[tuple[str, str]]]]:
        """`worn_outfits`: outfits worn (not turned down) from `since` up to
        `until`, as `(worn_on, [(slot, garment id)])`."""
        self._in_history(since, until)
        return [
            (o.worn_on, list(o.slots))
            for o in self.outfits
            if o.not_this is None and since <= o.worn_on <= until
        ]

    def worn_history(self, since: date, until: date) -> list[closet.ProjectedDay]:
        """`worn_history`: one `ProjectedDay` per worn outfit, plus a day that
        has wears but no outfit (its categorised garments only)."""
        out = [
            closet.ProjectedDay(
                worn_on,
                frozenset(garment for _, garment in slots),
                closet.outfit_key(slots),
            )
            for worn_on, slots in self.worn_outfits(since, until)
        ]
        covered = {p.day for p in out}
        loose: dict[date, list[tuple[str, str]]] = {}
        for gid, dates in self.wear_dates.items():
            garment = self.garments.get(gid)  # a wear can land after the garments
            category = garment.category if garment is not None else None
            if category is None:
                continue
            for worn_on in dates:
                if since <= worn_on <= until and worn_on not in covered:
                    loose.setdefault(worn_on, []).append((category.value, str(gid)))
        for worn_on, slots in loose.items():
            out.append(
                closet.ProjectedDay(
                    worn_on,
                    frozenset(garment for _, garment in slots),
                    closet.outfit_key(slots),
                )
            )
        return out

    def declined(self, day: date, occasion: str, bike: bool) -> set[frozenset[str]]:
        """`declined_today`: the keys of the outfits turned down on `day` for
        this occasion and bike."""
        self._in_history(day, day)
        return {
            closet.outfit_key(o.slots)
            for o in self.outfits
            if o.not_this is not None
            and o.worn_on == day
            and o.occasion == occasion
            and o.bike == bike
        }

    # --- overrides and plans -----------------------------------------------

    def override(self, day: date) -> ClosetDayOverride | None:
        """`load_override`, for a day from `first - window` to `last`."""
        if not self.first - timedelta(days=self.window) <= day <= self.last:
            raise ValueError(f"no overrides were loaded for {day}")
        return self.overrides.get(day)

    def _plan_range(self, day: date) -> None:
        if not (
            self.first - timedelta(days=self.window)
            <= day
            <= self.last + timedelta(days=self.window)
        ):
            raise ValueError(f"no plans were loaded for {day}")

    def plan(self, day: date, occasion: str, bike: bool) -> OutfitPlan | None:
        """`session.get(OutfitPlan, (day, occasion, bike))`."""
        self._plan_range(day)
        return self.plans.get((day, occasion, bike))

    def pinned_plans(self, after: date, until: date) -> list[OutfitPlan]:
        """Every pinned plan row with `after < day <= until`, whatever its
        occasion and bike, as `_later_pinned_tops` selects them."""
        self._plan_range(after + timedelta(days=1))
        self._plan_range(until)
        return [
            row
            for key, row in sorted(self.plans.items())
            if row.state == OutfitPlanState.PINNED and after < key[0] <= until
        ]

    def set_plan(self, row: OutfitPlan) -> None:
        """Take `row` as the stored plan for its key (after a write)."""
        self.plans[(row.day, row.occasion, row.bike)] = row

    def drop_plan(self, key: PlanKey) -> None:
        """Forget the plan for `key` (after a delete); absent is fine."""
        self.plans.pop(key, None)


def _label(
    name: str | None, subtype: str | None, colour: str | None, primary: str | None
) -> str:
    label = name or " ".join(p for p in (colour or primary, subtype) if p)
    return label or "unnamed piece"


async def load_snapshot(
    session: AsyncSession, first: date, last: date
) -> ClosetSnapshot:
    """Read everything the week planner needs for `first..last` in eight
    statements (see the module docstring). The rows are refreshed, not taken
    from the session's identity map."""
    fresh = {"populate_existing": True}

    # 1: the profile, and from it the window and how far back history reaches.
    profile_row = await session.scalar(
        select(ClosetProfile).where(ClosetProfile.id == 1).execution_options(**fresh)
    )
    profile = profile_out(profile_row)
    window = window_of(profile)
    history_since = first - timedelta(
        days=max(window, profile["repeat_outfit_weeks"] * 7, WEARS_WINDOW_DAYS)
    )
    snapshot = ClosetSnapshot(
        first=first,
        last=last,
        window=window,
        history_since=history_since,
        profile_row=profile_row,
        profile=profile,
        garments={},
        photos=set(),
    )

    # 2: every garment, with whether it has a photo.
    has_photo = exists().where(GarmentImage.garment_id == Garment.id)
    cutout = (
        select(GarmentImage.cutout_state)
        .where(GarmentImage.garment_id == Garment.id)
        .scalar_subquery()
    )
    for garment, photo, state in (
        await session.execute(
            select(Garment, has_photo, cutout).execution_options(**fresh)
        )
    ).all():
        snapshot.garments[garment.id] = garment
        if photo:
            snapshot.photos.add(garment.id)
            snapshot.cutouts[garment.id] = state or "none"

    # 3: wears by garment: the last one before the range, the count since the
    # last wash, and the dates inside the history window.
    for garment_id, before, since_wash, dates in (
        await session.execute(
            select(
                Wear.garment_id,
                func.max(Wear.worn_on).filter(
                    Wear.worn_on <= first - timedelta(days=WEARS_WINDOW_DAYS)
                ),
                func.count(Wear.id).filter(
                    or_(
                        Garment.last_washed_on.is_(None),
                        Wear.worn_on > Garment.last_washed_on,
                    )
                ),
                func.array_agg(Wear.worn_on).filter(
                    Wear.worn_on >= history_since, Wear.worn_on <= last
                ),
            )
            .join(Garment, Garment.id == Wear.garment_id)
            .group_by(Wear.garment_id)
        )
    ).all():
        if before is not None:
            snapshot.wear_before[garment_id] = before
        snapshot.wear_since_wash[garment_id] = since_wash
        if dates:
            snapshot.wear_dates[garment_id] = sorted(dates)

    # 4: the feedback in force over the range, newest first, active garments.
    for row, name, subtype, colour, primary in (
        await session.execute(
            select(
                GarmentFeedback,
                Garment.name,
                Garment.subtype,
                Garment.color_name,
                Garment.primary_color,
            )
            .join(Garment, Garment.id == GarmentFeedback.garment_id)
            .where(
                GarmentFeedback.day.between(first, last)
                | (GarmentFeedback.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION),
                Garment.status == GarmentStatus.ACTIVE,
            )
            .order_by(GarmentFeedback.created_at.desc(), GarmentFeedback.id)
            .execution_options(**fresh)
        )
    ).all():
        snapshot.feedback.append((row, _label(name, subtype, colour, primary)))

    # 5: the hours of the gridpoint fetched last, over the range.
    start, end = day_window(first, last)
    latest = (
        select(WeatherHour.gridpoint)
        .order_by(WeatherHour.fetched_at.desc())
        .limit(1)
        .scalar_subquery()
    )
    snapshot.hours = [
        Hour(r.starts_at, r.temp_f, r.precip_pct, r.wind_mph, r.short)
        for r in await session.execute(
            select(
                WeatherHour.starts_at,
                WeatherHour.temp_f,
                WeatherHour.precip_pct,
                WeatherHour.wind_mph,
                WeatherHour.short,
            )
            .where(
                WeatherHour.gridpoint == latest,
                WeatherHour.starts_at >= start,
                WeatherHour.starts_at < end,
            )
            .order_by(WeatherHour.starts_at)
        )
    ]

    # 6: outfits that have garments, over the history window.
    grouped: dict[
        uuid.UUID, tuple[date, str, bool, str | None, list[tuple[str, str]]]
    ] = {}
    for outfit_id, worn_on, occasion, bike, not_this, slot, garment_id in (
        await session.execute(
            select(
                Outfit.id,
                Outfit.worn_on,
                Outfit.occasion,
                Outfit.bike,
                Outfit.not_this,
                OutfitGarment.slot,
                OutfitGarment.garment_id,
            )
            .join(OutfitGarment, OutfitGarment.outfit_id == Outfit.id)
            .where(Outfit.worn_on >= history_since, Outfit.worn_on <= last)
            .order_by(Outfit.worn_on, Outfit.id)
        )
    ).all():
        grouped.setdefault(outfit_id, (worn_on, occasion, bike, not_this, []))[
            4
        ].append((slot.value, str(garment_id)))
    snapshot.outfits = [
        WornOutfit(outfit_id, worn_on, occasion, bike, not_this, tuple(slots))
        for outfit_id, (worn_on, occasion, bike, not_this, slots) in grouped.items()
    ]

    # 7: the overrides from the look-back through the range.
    snapshot.overrides = {
        o.day: o
        for o in await session.scalars(
            select(ClosetDayOverride)
            .where(
                ClosetDayOverride.day >= first - timedelta(days=window),
                ClosetDayOverride.day <= last,
            )
            .execution_options(**fresh)
        )
    }

    # 8: every plan row (any key) from the look-back through the look-ahead.
    snapshot.plans = {
        (p.day, p.occasion, p.bike): p
        for p in await session.scalars(
            select(OutfitPlan)
            .where(
                OutfitPlan.day >= first - timedelta(days=window),
                OutfitPlan.day <= last + timedelta(days=window),
            )
            .execution_options(**fresh)
        )
    }
    return snapshot
