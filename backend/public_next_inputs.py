"""One load of everything GET /api/public/next and GET /api/public/pick-for-me
build their bodies from (#1009, spike #980).

Before this, one /next miss read `items` four times (the public rows, the
games, the comics, the last finish), `recommendations` four times (the
frozen-batch scan, the rows, one max() per kind) and the comic holds twice,
and /pick-for-me repeated the public-row load. Now each is one read, shared
by both builders. Each route still builds on its own miss with its own
cache; the loader is not cached across them.

What may not leave this module: a private row. Private games are read only
to give the taste its titles (and, for the Already own exception in
next_load.taste_sparing_owned, the identity of the game) and are reduced to
`PrivateGame` records at once; no private `Item` is kept, so no field of one
can reach a body.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, time

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from comics import VolumeHold, held_ranges, load_holds_many
from models import (
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    PickAction,
    PickEvent,
    Recommendation,
    RecommendationKind,
    RecommendationStatus,
)
from next_list import public_taste
from next_load import NextData, _candidate, catalogue_times
from picker_routes import load_play_records, to_picker_item
from public_comics import read_marks_by_item
from public_picks import PublicInputs


@dataclass(frozen=True)
class PrivateGame:
    """A private game as the public side may hold it: its title (the taste
    scans reasons for it) and the identity the Already own exception matches
    on. Nothing else of the row."""

    title: str
    external_source: str | None
    external_id: str | None
    platform_id: int | None


@dataclass(frozen=True)
class StoreInputs:
    """What the store sections and the Tonight lanes read beyond the picks:
    Radar and Discover rows, the games a reason may name, the last public
    finish, the comics' holds and the catalogue's run times."""

    data: NextData
    last_finish: Item | None
    comics: list[Item]
    comic_held: dict
    catalogue: dict


@dataclass(frozen=True)
class PublicNextInputs:
    """`picks` is what Pick for me reads (public_picks.load_public_inputs's
    shape); `store` is None when only that is wanted."""

    picks: PublicInputs
    store: StoreInputs | None


def _shown(rows: list[Recommendation]) -> list[Recommendation]:
    """The rows the public page shows, in the order given: pending rows plus
    the answered rows of each kind's latest generation (Radar's per platform)
    while it still has a pending row, per next_load._frozen_batches (read
    there for the reasoning), computed over rows already in memory."""
    groups: dict[tuple, dict] = {}
    for row in rows:
        per_platform = row.kind == RecommendationKind.RADAR
        key = (row.kind, row.platform_id if per_platform else None)
        group = groups.setdefault(key, {"at": row.generated_at, "rows": []})
        group["at"] = max(group["at"], row.generated_at)
        group["rows"].append(row)
    frozen: list[tuple] = []
    for (kind, platform_id), group in groups.items():
        latest = [row for row in group["rows"] if row.generated_at == group["at"]]
        if any(row.status == RecommendationStatus.PENDING for row in latest):
            batches = {row.batch_id for row in latest if row.batch_id is not None}
            frozen.append((kind, platform_id, batches))

    def is_shown(row: Recommendation) -> bool:
        if row.status == RecommendationStatus.PENDING:
            return True
        return any(
            row.kind == kind
            and row.batch_id in batches
            and (platform_id is None or row.platform_id == platform_id)
            for kind, platform_id, batches in frozen
        )

    return [row for row in rows if is_shown(row)]


def _generated_at(rows: list[Recommendation]) -> dict[str, datetime | None]:
    out: dict[str, datetime | None] = {}
    for kind in RecommendationKind:
        times = [row.generated_at for row in rows if row.kind == kind]
        out[kind.value] = max(times, default=None)
    return out


def _last_finish(games: list[Item]) -> Item | None:
    """The owned public game finished most recently (a NULL owned_format
    counts as owned, as picker counts it), the later title on a tie."""
    return max(
        (
            item
            for item in games
            if item.status == ItemStatus.FINISHED
            and item.finished_at is not None
            and (item.owned_format is None or item.owned_format != OwnedFormat.NONE)
        ),
        key=lambda item: (item.finished_at, item.title),
        default=None,
    )


async def load_public_next_inputs(
    session: AsyncSession, now: datetime, *, store: bool = True
) -> PublicNextInputs:
    """Reads items, recommendations and the comic holds once each.

    `store=False` (Pick for me) skips the recommendations, the private games
    and the catalogue runs, which only /next reads."""
    wanted = Item.is_public.is_(True)
    if store:
        wanted = or_(wanted, Item.type == ItemType.GAME)
    every = list((await session.execute(select(Item).where(wanted))).scalars())
    rows = [item for item in every if item.is_public]
    private_games = [
        PrivateGame(
            item.title, item.external_source, item.external_id, item.platform_id
        )
        for item in every
        if not item.is_public
    ]
    del every  # private rows go no further
    comics = [item for item in rows if item.type == ItemType.COMIC]
    ids = [item.id for item in rows]
    plays = await load_play_records(session, ids) if ids else {}
    midnight = datetime.combine(now.astimezone(UTC).date(), time.min, tzinfo=UTC)
    never = (
        (
            await session.execute(
                select(PickEvent.item_id).where(
                    PickEvent.item_id.in_(ids),
                    PickEvent.action == PickAction.NEVER,
                    PickEvent.created_at < midnight,
                )
            )
        ).scalars()
        if ids
        else ()
    )
    comic_ids = [item.id for item in comics]
    marks = await read_marks_by_item(session, comic_ids) if ids else {}
    holds: dict[object, list[VolumeHold]] = await load_holds_many(session, comic_ids)
    picks = PublicInputs(
        rows={str(item.id): item for item in rows},
        items=[
            to_picker_item(
                item,
                play=plays.get(item.id),
                read_marks=marks.get(item.id, 0),
                held=held_ranges(holds.get(item.id)),
            )
            for item in rows
        ],
        never=frozenset(str(item_id) for item_id in never),
    )
    if not store:
        return PublicNextInputs(picks=picks, store=None)

    recommendations = list(
        await session.scalars(
            select(Recommendation).order_by(
                Recommendation.score.desc(),
                Recommendation.title,
                Recommendation.platform_id,
                Recommendation.external_id,
            )
        )
    )
    public_games = [item for item in rows if item.type == ItemType.GAME]
    data = NextData(
        candidates=[_candidate(row) for row in _shown(recommendations)],
        taste=public_taste(
            [to_picker_item(item) for item in public_games],
            [game.title for game in private_games],
        ),
        public_games=public_games,
        generated_at=_generated_at(recommendations),
        private_games=private_games,
    )
    return PublicNextInputs(
        picks=picks,
        store=StoreInputs(
            data=data,
            last_finish=_last_finish(public_games),
            comics=comics,
            comic_held={item_id: held_ranges(v) for item_id, v in holds.items()},
            catalogue=await catalogue_times(session),
        ),
    )
