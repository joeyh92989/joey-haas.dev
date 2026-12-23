"""Comics: the queries and writes that touch the database.

The async half of the comics module: reads the volume holds and read marks
for titles and writes `comic_issues` marks. The rules these feed on live in
`comics.domain`, which stays pure (no SQLAlchemy, no models).
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping, Sequence
from datetime import date
from enum import Enum
from typing import Any, TypeVar

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer

from comics.domain import (
    JsonDict,
    Marks,
    MarksResult,
    VolumeHold,
    held_ranges,
    mark_plan,
    merge,
    read_dates,
    row_run,
    volume_counts,
    volume_reads,
)
from models import ComicIssue, ComicVolume, ComicVolumeCollect, Item, ItemType

_ItemId = TypeVar("_ItemId")

# Rows per stub INSERT in sync_marks (5 binds each, far under asyncpg's 32767).
INSERT_CHUNK = 1000


class _LeftOut(Enum):
    """`new_read_on` not passed, which is not the same as passing None."""

    LEFT_OUT = 0


async def issues_read_many(
    session: AsyncSession, item_ids: Iterable[object]
) -> dict[object, int]:
    """How many issues of each title carry a read mark, in one grouped query
    (every asked id is a key, 0 when none). The one definition of "issues
    read", the public stats' too: a mark is one (title, number), so an issue
    read as a single and through a volume counts once."""
    ids = list(item_ids)
    counts = dict.fromkeys(ids, 0)
    if not ids:
        return counts
    rows = await session.execute(
        select(ComicIssue.item_id, func.count())
        .where(ComicIssue.item_id.in_(ids), ComicIssue.read.is_(True))
        .group_by(ComicIssue.item_id)
    )
    counts.update({item_id: n for item_id, n in rows})  # noqa: C416 -- a Result has keys(); dict(rows) would read it as a mapping
    return counts


def _linked_range(
    collect: ComicVolumeCollect | None, wanted: set[Any]
) -> tuple[int, int] | None:
    """The (from, to) a collect row links for one of the wanted titles; None
    for the outer join's empty side, another title's link or a text-only one."""
    if (
        collect is not None
        and collect.item_id in wanted
        and collect.from_number is not None
        and collect.to_number is not None
    ):
        return (collect.from_number, collect.to_number)
    return None


async def load_holds_many(
    session: AsyncSession, item_ids: Iterable[_ItemId]
) -> dict[_ItemId, list[VolumeHold]]:
    """`load_holds` for several rows in one query, keyed by item id (every
    asked id is a key, empty when it has no volumes)."""
    ids = list(item_ids)
    out: dict[_ItemId, list[VolumeHold]] = {i: [] for i in ids}
    if not ids:
        return out
    rows = await session.execute(
        select(ComicVolume, ComicVolumeCollect)
        .outerjoin(ComicVolumeCollect, ComicVolumeCollect.volume_id == ComicVolume.id)
        .where(
            or_(
                ComicVolume.item_id.in_(ids),
                ComicVolumeCollect.item_id.in_(ids),
            )
        )
        .order_by(ComicVolume.position, ComicVolume.slug, ComicVolumeCollect.position)
    )
    wanted = set(ids)
    volumes: dict[object, ComicVolume] = {}
    ranges: dict[tuple[object, object], list[tuple[int, int]]] = {}
    for volume, collect in rows:
        volumes[volume.id] = volume
        linked = _linked_range(collect, wanted)
        if linked is not None:
            ranges.setdefault((volume.id, collect.item_id), []).append(linked)
    for volume in volumes.values():
        for item_id in wanted:
            mine = ranges.get((volume.id, item_id), [])
            if volume.item_id != item_id and not mine:
                continue
            out[item_id].append(
                VolumeHold(
                    volume_id=volume.id,
                    slug=volume.slug,
                    label=volume.label,
                    owned=volume.owned,
                    read=volume.read,
                    own=volume.item_id == item_id,
                    ranges=tuple(merge(mine)),
                    line_number=volume.line_number,
                    kind=volume.kind,
                    kind_raw=volume.kind_raw,
                    cover_url=volume.cover_url,
                    read_on=volume.read_on,
                )
            )
    return out


async def load_holds(session: AsyncSession, item_id: object) -> list[VolumeHold]:
    """Every volume that can hold issues of this row: its own, and any other
    title's volume with a collects entry linked to it. One query."""
    return (await load_holds_many(session, [item_id]))[item_id]


async def sync_marks(
    session: AsyncSession,
    item: Item,
    *,
    from_read_to: bool = False,
    reads: set[int] | None = None,
    new_read_on: date | _LeftOut | None = _LeftOut.LEFT_OUT,
    restore: Mapping[int, date | None] | None = None,
) -> MarksResult:
    """Sets the marks on a comic's issue rows from its ranges, its owned
    volumes and read_to: the one writer of `comic_issues.owned/read/skipped`
    and `read_on`.

    Volumes are the source of what a book holds (#326): the owned volumes'
    linked collects ranges count as held, and a volume marked read marks its
    issues read.

    From 5c the marks are the record of what is read, one book at a time, so
    a write that does not say otherwise keeps every `read` mark of a row that
    stays owned (a newly held number reads as `read_to` says). Say otherwise
    with `from_read_to=True` (a write that set `read_to`: every owned issue up
    to it is read, those above are not) or `reads` (exactly these numbers are
    read, when owned: the mark route).

    Inserts a stub (null `cv_id`, which `comics.issues.sync_series` fills when
    the issue arrives) for a held or skipped number with no row, and clears the
    marks of a row no longer held, and deletes a stub that has no mark left
    (a row with a `cv_id` is never deleted). Idempotent. Flushes, never
    commits: every comic write path calls it in its own transaction. Raises
    RangeError on malformed stored ranges. A row that is not a comic has its
    marks cleared and its stubs removed.

    Read dates (#1301): an issue that becomes read here takes `new_read_on`
    (None for no date); left out, the date of a read, owned volume covering
    it, the earliest first, else none. An issue already read keeps its date.
    `restore` is `{number: date | None}` for issues read after this write: it
    wins for a newly read one, and on an already read one may only set a
    missing date or clear one, never replace it. A cleared mark or a deleted
    stub loses its date. No clock is read here: the day is the caller's.
    """
    # A row that is not (or is no longer) a comic holds no marks: an empty
    # plan clears its rows and removes its stubs.
    await session.flush()  # the item has its id, and its ranges are written
    restore = restore or {}
    volume_read: set[int] = set()
    book_dates: dict[int, date] = {}
    if item.type == ItemType.COMIC:
        holds = await load_holds(session, item.id)
        volume_read = volume_reads(holds)
        book_dates = read_dates(holds)
        plan = mark_plan(
            item.issues_owned,
            item.issues_skipped,
            held_ranges(holds),
            item.read_to,
            volume_read,
        )
    else:
        plan = {}
    # Stubs go in with ON CONFLICT DO NOTHING: `sync_series` may have written
    # the same number since (a Comic Vine row wins), and the rows are read
    # back below, after the insert, so that row gets its marks too.
    if reads is not None:
        plan = {
            n: Marks(m.owned, m.owned and n in reads, m.skipped)
            for n, m in plan.items()
        }
    added = 0
    # Stubs this call inserted: they were neither owned nor read before it.
    new_read: set[int] = set()
    new_owned: set[int] = set()
    # Read before this write and not after it, deleted stubs included.
    new_unread: set[int] = set()
    if plan:
        # In chunks: one multi-row INSERT of a big range (a hand-typed
        # #1-9999) would pass asyncpg's 32767 bind-parameter limit.
        entries = list(plan.items())
        for start in range(0, len(entries), INSERT_CHUNK):
            inserted = await session.execute(
                insert(ComicIssue)
                .values(
                    [
                        {
                            "item_id": item.id,
                            "number": n,
                            "owned": m.owned,
                            "read": m.read,
                            "skipped": m.skipped,
                        }
                        for n, m in entries[start : start + INSERT_CHUNK]
                    ]
                )
                .on_conflict_do_nothing(index_elements=["item_id", "number"])
                .returning(ComicIssue.number, ComicIssue.owned, ComicIssue.read)
            )
            for number, owned, read in inserted:
                added += 1
                if owned:
                    new_owned.add(number)
                if read:
                    new_read.add(number)
    rows = await session.scalars(
        select(ComicIssue)
        .where(ComicIssue.item_id == item.id)
        .options(defer(ComicIssue.description))
        .execution_options(populate_existing=True)
    )
    changed = removed = 0
    cleared: dict[int, date] = {}
    dated: list[int] = []
    for row in rows:
        want = plan.get(row.number)
        if want is None and row.cv_id is None:
            # Our own stub with nothing left to mark: never a Comic Vine row.
            if row.read_on is not None:
                cleared[row.number] = row.read_on
            if row.read:
                new_unread.add(row.number)
            await session.delete(row)
            removed += 1
            continue
        want = want or Marks()
        if reads is not None:
            want = Marks(want.owned, want.owned and row.number in reads, want.skipped)
        elif not from_read_to and want.owned and row.owned:
            want = Marks(True, row.read or row.number in volume_read, False)
        if want.owned and not row.owned:
            new_owned.add(row.number)
        if want.read and not row.read:
            new_read.add(row.number)
        if row.read and not want.read:
            new_unread.add(row.number)
        before = row.read_on
        after = before
        if not want.read:
            after = None
        elif row.number in new_read:
            if row.number in restore:
                after = restore[row.number]
            elif isinstance(new_read_on, _LeftOut):
                after = book_dates.get(row.number)
            else:
                after = new_read_on
        elif row.number in restore and (before is None or restore[row.number] is None):
            after = restore[row.number]
        if after != before:
            row.read_on = after
            if before is None:
                dated.append(row.number)
            elif after is None:
                cleared[row.number] = before
        if (row.owned, row.read, row.skipped) != (want.owned, want.read, want.skipped):
            row.owned, row.read, row.skipped = want.owned, want.read, want.skipped
            changed += 1
    await session.flush()
    return MarksResult(
        len(plan),
        added,
        changed,
        removed,
        cleared=cleared,
        dated=tuple(sorted(dated)),
        newly_read=tuple(sorted(new_read)),
        newly_owned=tuple(sorted(new_owned)),
        newly_unread=tuple(sorted(new_unread)),
    )


async def read_numbers_many(
    session: AsyncSession, item_ids: Iterable[_ItemId]
) -> dict[_ItemId, set[int]]:
    """The issue numbers carrying a read mark, per title (every asked id is a
    key), in one query. A mark is one (title, number): the count is the same
    "issues read" as `issues_read_many`."""
    ids = list(item_ids)
    # Keyed by the caller's ids; the rows' item_id is the same value, untyped.
    out: dict[Any, set[int]] = {i: set() for i in ids}
    if ids:
        rows = await session.execute(
            select(ComicIssue.item_id, ComicIssue.number).where(
                ComicIssue.item_id.in_(ids),
                ComicIssue.read.is_(True),
            )
        )
        for item_id, number in rows:
            out[item_id].add(number)
    return out


async def run_for_items(
    session: AsyncSession,
    items: Sequence[Item],
    holds: dict[uuid.UUID, list[VolumeHold]],
    read: dict[uuid.UUID, set[int]] | None = None,
) -> dict[uuid.UUID, JsonDict]:
    """`row_run` for each comic row, every caller on the same inputs: the
    stored status, the read marks and the owned and read volumes. `holds` is
    `load_holds_many`'s answer; `read` is `read_numbers_many`'s, when the
    caller already has it."""
    if read is None:
        read = await read_numbers_many(session, [item.id for item in items])
    return {
        item.id: row_run(
            item.issues_owned,
            item.issues_skipped,
            held_ranges(holds[item.id]),
            item.read_to,
            item.source_metadata,
            status=item.status.value,
            read_marks=len(read[item.id]),
            volumes=volume_counts(holds[item.id], read[item.id], item.read_to),
        )
        for item in items
    }


async def free_slug(session: AsyncSession, item_id: uuid.UUID) -> str:
    """The smallest unused `vol-<n>` (from n=1) among the title's volume slugs."""
    taken = set(
        await session.scalars(
            select(ComicVolume.slug).where(ComicVolume.item_id == item_id)
        )
    )
    n = 1
    while f"vol-{n}" in taken:
        n += 1
    return f"vol-{n}"


async def next_position(session: AsyncSession, item_id: uuid.UUID) -> int:
    """The title's highest volume position plus one; 0 when it has none."""
    top = await session.scalar(
        select(func.max(ComicVolume.position)).where(ComicVolume.item_id == item_id)
    )
    return 0 if top is None else top + 1


async def next_slot(session: AsyncSession, item_id: uuid.UUID) -> tuple[str, int]:
    """The slug and position the title's next volume takes."""
    return await free_slug(session, item_id), await next_position(session, item_id)
