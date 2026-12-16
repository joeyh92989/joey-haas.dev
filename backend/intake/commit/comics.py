from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import func, select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from comics.domain import (
    edition_issues,
    expand,
    format_ranges,
    parse_ranges,
)
from comics.store import load_holds_many, run_for_items
from intake.comic_books import BookEditError, typed_books
from intake.commit.rows import _is_comic, _key, _placed, _shelf_item, shelf_row
from intake.commit.types import Refusal, S
from intake.kinds import REGISTRY
from intake.volume_plan import (
    VolumePlan,
    already_held_many,
    book_plan,
    books_preview,
    find_manual_titles,
    is_book,
    preview,
    title_key,
    typed_key,
    typed_plans,
    write_volume,
)
from models import (
    ComicIssue,
    ComicShelfFormat,
    ComicVolume,
    IntakeEntry,
    Item,
)
from shelf.schemas import ItemIn


@dataclass
class _Series:
    """One comic series in a sitting: the first written entry's row (None
    when every entry was marked owned), every entry's issue ranges, and the
    shelf format Details set (the first entry that has one)."""

    row: ItemIn | None = None
    entry: IntakeEntry | None = None
    issues: list[str | None] = field(default_factory=list)
    shelf_format: ComicShelfFormat | None = None
    # True when `shelf_format` is only what a collected book implies, not
    # something Details set: it never overrides a series' own format.
    shelf_derived: bool = False
    # (entry, row) of each entry that brings volumes, owned or not: a
    # photographed collected book, or an entry with Details' typed books.
    books: list[tuple[IntakeEntry, ItemIn]] = field(default_factory=list)
    # The books whose volume is not written yet, with what each would be.
    fresh: list[tuple[IntakeEntry, ItemIn, VolumePlan]] = field(default_factory=list)


@dataclass
class _Loose:
    """Collected books with no series match that share one title (by name,
    `title_key`): an existing title with no external id and that name is
    reused (the oldest); otherwise one is made with the detected name and no
    external id. Each book is a volume on it."""

    row: ItemIn
    entry: IntakeEntry
    books: list[tuple[IntakeEntry, ItemIn]] = field(default_factory=list)
    fresh: list[tuple[IntakeEntry, ItemIn, VolumePlan]] = field(default_factory=list)
    # The title the books go on: an existing one of the same name (reused),
    # or the one made for them just before the volumes are written.
    item: Item | None = None


_COLLECTED = (ComicShelfFormat.TRADES, ComicShelfFormat.OMNIBUS)


def _typed_books(entry: IntakeEntry, made: ItemIn) -> list[dict] | Refusal:
    """The collected books Details typed on this entry (`payload.books`):
    only a trades or omnibus row of an entry that is not a photographed book
    or marked owned, so a row switched back to singles writes none. A book
    the write rules refuse is a refusal on field `books`."""
    if (
        entry.state is S.OWNED
        or is_book(entry.payload)
        or made.shelf_format not in _COLLECTED
    ):
        return []
    try:
        return typed_books(entry.payload)
    except BookEditError as error:
        return Refusal(entry.id, "books", str(error))


def _typed_of(entry: IntakeEntry, made: ItemIn) -> list[dict]:
    """`_typed_books` for an entry already checked: no refusal is possible."""
    typed = _typed_books(entry, made)
    return [] if isinstance(typed, Refusal) else typed


def _book_plans(
    entry: IntakeEntry,
    made: ItemIn,
    item: Item | None,
    chosen: dict[str, Any] | None,
    typed: list[dict],
) -> list[VolumePlan]:
    """The volumes an entry writes: its one photographed book, or each book
    Details typed. The one place both are planned, so the sitting and the
    add bar write the same volumes."""
    if is_book(entry.payload):
        return [book_plan(entry.payload or {}, made.model_dump(), item, chosen)]
    return typed_plans(entry.id, typed, made.title)


def _volume_ids(entry: IntakeEntry, made: ItemIn, typed: list[dict]) -> list[uuid.UUID]:
    """The `intake_entry_id`s this entry's volumes are written under."""
    if is_book(entry.payload):
        return [entry.id]
    return [typed_key(entry.id, index) for index in range(len(typed))]


def _typed_json(plan: VolumePlan) -> dict[str, Any]:
    """A typed book as Done lists it ("adds Vol. 1 (Trade, #1-6)")."""
    low, high = plan.collects[0].link  # pyright: ignore[reportGeneralTypeIssues]
    return {
        "kind": plan.kind_raw or plan.kind,
        "label": plan.label,
        "from": low,
        "to": high,
    }


def _clear_skips(item: Item, editions: list[dict]) -> None:
    """A volume that now covers a skipped issue takes it out of the
    skipped ones (Got it's rule), canonicalised through comics/domain.py."""
    skipped = expand(parse_ranges(item.issues_skipped))
    covered = skipped & edition_issues(editions)
    if covered:
        item.issues_skipped = format_ranges(skipped - covered) or None


def _volume_json(volume: ComicVolume, title: Item, created: bool) -> dict[str, Any]:
    """One new volume as the commit's answer lists it."""
    return {
        "id": str(volume.id),
        "slug": volume.slug,
        "label": volume.label,
        "kind": volume.kind,
        "line_number": volume.line_number,
        "title": title.title,
        "title_id": str(title.id),
        "title_created": created,
    }


async def _write_volumes(
    session: AsyncSession,
    title: Item,
    fresh: list[tuple[IntakeEntry, ItemIn, VolumePlan]],
    *,
    title_created: bool,
    volumes_new: list[dict[str, Any]],
    titles_created: list[dict[str, Any]],
) -> int:
    """Writes each fresh book as a volume on `title` (locked by the caller,
    or new). A range a book links to its own title takes those issues out of
    the title's skipped ones, as an edition did (Got it's rule). Returns how
    many volumes were made; one written by a second writer meanwhile is not
    counted again."""
    made = 0
    for entry, _, plan in fresh:
        volume, created = await write_volume(
            session, title, plan.entry_key or entry.id, plan
        )
        if not created:
            continue
        made += 1
        volumes_new.append(_volume_json(volume, title, title_created))
        _clear_skips(
            title,
            [{"from": c.link[0], "to": c.link[1]} for c in plan.collects if c.link],
        )
    if made and title_created:
        titles_created.append({"id": str(title.id), "title": title.title})
    return made


async def _series_on_shelf(
    session: AsyncSession, series: dict[tuple[str, str], _Series]
) -> dict[tuple[str, str], Item]:
    """The sitting's series already in `items`, locked for the write."""
    if not series:
        return {}
    found = await session.scalars(
        select(Item)
        .where(tuple_(Item.external_source, Item.external_id).in_(list(series)))
        .order_by(Item.id)  # locks are taken in one order, whoever commits
        .with_for_update()
    )
    shelf: dict[tuple[str, str], Item] = {}
    for item in found:
        if item.external_source is None or item.external_id is None:
            continue  # the IN (...) above never matches a NULL
        shelf[(item.external_source, item.external_id)] = item
    return shelf


async def series_on_shelf_for(
    session: AsyncSession, entries: list[IntakeEntry]
) -> dict[uuid.UUID, dict[str, Any]]:
    """Each comic entry whose series is already on the shelf, by the
    commit's own key, with that series' run as it stands now, so Check can
    say what the entry adds before anything is written. Entries without a
    match, or not comics, are left out."""
    keys: dict[uuid.UUID, tuple[str, str]] = {}
    for entry in entries:
        kind = REGISTRY.get(entry.kind)
        if not _is_comic(kind):
            continue
        key = _key(shelf_row(kind, _placed(kind, entry)))
        if key is not None:
            keys[entry.id] = key
    if not keys:
        return {}
    found = await session.scalars(
        select(Item).where(
            tuple_(Item.external_source, Item.external_id).in_(set(keys.values()))
        )
    )
    items = {(item.external_source, item.external_id): item for item in found}
    if not items:
        return {}
    # The highest issue the synced issue rows know, for Check's run check.
    issue_max = dict(
        (
            await session.execute(
                select(ComicIssue.item_id, func.max(ComicIssue.number))
                .where(
                    ComicIssue.item_id.in_([item.id for item in items.values()]),
                    ComicIssue.cv_id.is_not(None),  # a stub is no synced issue
                )
                .group_by(ComicIssue.item_id)
            )
        ).all()
    )
    holds = await load_holds_many(session, [item.id for item in items.values()])
    runs = await run_for_items(session, list(items.values()), holds)
    shelf: dict[uuid.UUID, dict[str, Any]] = {}
    for entry_id, key in keys.items():
        item = items.get(key)
        if item is None:
            continue
        run = runs[item.id]
        shelf[entry_id] = {
            "item_id": str(item.id),
            "title": item.title,
            "cover_url": item.cover_url,
            "owned": run["owned"],
            "owned_text": run["owned_text"],
            "released": run["released"],
            "ongoing": run["ongoing"],
            "issue_max": issue_max.get(item.id),
        }
    return shelf


async def comic_adds_for(
    session: AsyncSession, entries: list[IntakeEntry]
) -> dict[uuid.UUID, dict[str, Any]]:
    """What each comic entry adds, for Check, before anything is written:
    `adds` (a volume, or an issue), `title_will_be_created` and, for a
    collected book, `contents_preview`. The volume is planned by the same
    function the commit plans it with (`volume_plan.book_plan`), from the
    same row and title, so the preview is what the commit writes. Reads only
    the shelf: no model, no network."""
    rows: dict[uuid.UUID, tuple[IntakeEntry, dict[str, Any]]] = {}
    typed: dict[uuid.UUID, list[dict]] = {}
    for entry in entries:
        kind = REGISTRY.get(entry.kind)
        if not _is_comic(kind):
            continue
        entry = _placed(kind, entry)
        made = _shelf_item(kind, entry)
        rows[entry.id] = (
            entry,
            shelf_row(kind, entry) if isinstance(made, Refusal) else made.model_dump(),
        )
        if not isinstance(made, Refusal):
            # Details' typed books: a bad one is a refusal the commit reports.
            books = _typed_books(entry, made)
            if books and not isinstance(books, Refusal):
                typed[entry.id] = books
    if not rows:
        return {}
    keys = {k for _, row in rows.values() if (k := _key(row)) is not None}
    on_shelf = {}
    if keys:
        found = await session.scalars(
            select(Item).where(tuple_(Item.external_source, Item.external_id).in_(keys))
        )
        on_shelf = {(item.external_source, item.external_id): item for item in found}
    # A book with no match goes on the title of its name, when one exists.
    manual = await find_manual_titles(
        session,
        [
            row["title"]
            for entry, row in rows.values()
            if _key(row) is None and is_book(entry.payload)
        ],
    )
    planned: dict[uuid.UUID, tuple[Item | None, VolumePlan | None]] = {}
    for entry_id, (entry, row) in rows.items():
        payload = entry.payload or {}
        key = _key(row)
        book = is_book(payload)
        if key is not None:
            item = on_shelf.get(key)
        else:
            item = manual.get(title_key(row["title"])) if book else None
        plan = book_plan(payload, row, item, entry.chosen) if book else None
        planned[entry_id] = (item, plan)
    held = await already_held_many(
        session,
        {
            entry_id: (item, plan, rows[entry_id][0].payload or {})
            for entry_id, (item, plan) in planned.items()
            if plan
        },
    )
    shown: dict[uuid.UUID, dict[str, Any]] = {}
    for entry_id, (entry, _row) in rows.items():
        item, plan = planned[entry_id]
        shown[entry_id] = preview(entry.payload or {}, plan, item, held.get(entry_id))
        if entry_id in typed:
            shown[entry_id]["books_preview"] = books_preview(typed[entry_id])
    return shown


def _with_issues(row: ItemIn, issues: set[int]) -> ItemIn:
    """The first entry's row carrying the series' joined issues."""
    fields = row.model_dump(exclude_unset=True)
    fields["issues_owned"] = format_ranges(issues) or None
    return ItemIn.model_validate(fields)


async def _made_titles(
    session: AsyncSession,
    series: dict[tuple[str, str], _Series],
    on_shelf: dict[tuple[str, str], Item],
) -> list[tuple[Item, list]]:
    """The series this commit made that hold new volumes, with those books
    (found by their key, which also finds one a second writer made first)."""
    wanted = [k for k, f in series.items() if f.fresh and k not in on_shelf]
    found: list[tuple[Item, list]] = []
    if wanted:
        items = await session.scalars(
            select(Item)
            .where(tuple_(Item.external_source, Item.external_id).in_(wanted))
            .order_by(Item.id)
            .with_for_update()
        )
        by_key = {(i.external_source, i.external_id): i for i in items}
        found += [(by_key[k], series[k].fresh) for k in wanted if k in by_key]
    return found
