"""The dated reads in /api/public/comics (#1302): `reads` and
`undated_issues_read`. `comics.py` builds the body from them; nothing here
imports it.

An allowlist like the rest of the package: callers pass PUBLIC titles only.
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable, Mapping, Sequence
from datetime import date
from typing import Literal, NamedTuple

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from comics.domain import VolumeHold, expand
from models import ComicIssue, Item


class PublicComicRead(BaseModel):
    """What was read of one series on one day: a book, or the issues no book
    of that day covers. Every number is this series' own."""

    kind: Literal["issues", "book"]
    item_id: uuid.UUID
    item_slug: str | None = None
    title: str
    numbers: list[int]
    # Both null on an `issues` row.
    volume_slug: str | None
    label: str | None
    cover_url: str | None
    read_on: date


class ReadIssue(NamedTuple):
    """One owned, read issue: all `comic_reads` needs of the row."""

    item_id: uuid.UUID
    number: int
    read_on: date | None
    cover_url: str | None


def _read_row(
    item: Item,
    read_on: date,
    numbers: list[int],
    cover_url: str | None,
    book: VolumeHold | None = None,
) -> PublicComicRead:
    """A `reads` row: the book's, or without one the title's `issues` row."""
    return PublicComicRead(
        kind="book" if book else "issues",
        item_id=item.id,
        item_slug=item.slug,
        title=item.title,
        numbers=numbers,
        volume_slug=book.slug if book else None,
        label=book.label if book else None,
        cover_url=cover_url or item.cover_url,
        read_on=read_on,
    )


def comic_reads(
    items: Iterable[Item],
    issues: Iterable[ReadIssue],
    holds: Mapping[uuid.UUID, Sequence[VolumeHold]],
) -> tuple[list[PublicComicRead], int]:
    """(the dated reads, the undated issues read) over PUBLIC titles; `items`
    are those, `issues` their owned and read issues, `holds` `load_holds_many`'s.

    A book row is an owned, read, dated book of the title itself (`own`), and
    lists only the title's own issues. Each read issue goes to one place: the
    first such book, in line order, that covers it and has the same date; else
    the title's `issues` row for its date; with no date, the undated count.

    Ordered by date (newest first), title, item id, books before issues, then
    the book's place in its line: a total order, so the nightly compare sees a
    change only when the data changes.
    """
    by_title: dict[uuid.UUID, dict[int, ReadIssue]] = {}
    for issue in issues:
        by_title.setdefault(issue.item_id, {})[issue.number] = issue
    # Each row with its place within one title's day: books, then issues.
    keyed: list[tuple[tuple[int, int], PublicComicRead]] = []
    undated = 0
    for item in items:
        left = dict(by_title.get(item.id, {}))
        undated += sum(issue.read_on is None for issue in left.values())

        # The holds come in position then slug order, which the stable sort
        # keeps among books of the same (or no) line number.
        books = sorted(
            (h for h in holds.get(item.id, ()) if h.own and h.owned and h.read),
            key=lambda h: (h.line_number is None, h.line_number or 0),
        )
        for place, book in enumerate(books):
            if book.read_on is None:
                continue
            numbers = sorted(
                n
                for n in expand(book.ranges)
                if n in left and left[n].read_on == book.read_on
            )
            for n in numbers:
                del left[n]
            row = _read_row(item, book.read_on, numbers, book.cover_url, book)
            keyed.append(((0, place), row))
        days: dict[date, list[int]] = {}
        for number, issue in sorted(left.items()):
            if issue.read_on is not None:
                days.setdefault(issue.read_on, []).append(number)
        for day, numbers in days.items():
            row = _read_row(item, day, numbers, left[numbers[-1]].cover_url)
            keyed.append(((1, 0), row))
    keyed.sort(
        key=lambda pair: (
            -pair[1].read_on.toordinal(),
            pair[1].title.casefold(),
            str(pair[1].item_id),
            pair[0],
        )
    )
    return [row for _, row in keyed], undated


async def read_issues(
    session: AsyncSession, item_ids: Iterable[uuid.UUID]
) -> list[ReadIssue]:
    """The owned, read issues of these series, in one query."""
    ids = list(item_ids)
    if not ids:
        return []
    rows = await session.execute(
        select(
            ComicIssue.item_id,
            ComicIssue.number,
            ComicIssue.read_on,
            ComicIssue.cover_url,
        ).where(
            ComicIssue.item_id.in_(ids),
            ComicIssue.owned.is_(True),
            ComicIssue.read.is_(True),
        )
    )
    return [ReadIssue(*row) for row in rows]
