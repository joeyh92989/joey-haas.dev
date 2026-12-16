from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from comics.domain import (
    expand,
    parse_ranges,
)
from comics.routes import got_issues
from comics.store import sync_marks
from intake.commit.comics import (
    _book_plans,
    _Series,
    _series_on_shelf,
    _typed_books,
    _typed_json,
    _volume_ids,
    _write_volumes,
)
from intake.commit.rows import _is_comic, _key, _placed, _shelf_item, _typed_garment
from intake.commit.types import Refusal, S, SeriesGrew
from intake.kinds import REGISTRY
from intake.volume_plan import (
    VolumePlan,
    existing_volumes,
    find_manual_titles,
    is_book,
    title_key,
)
from models import (
    IntakeArea,
    IntakeEntry,
    Item,
)
from shelf.commit import RowRefused, commit_items
from shelf.schemas import ItemIn


@dataclass
class SingleAdd:
    """What one add bar commit did: the counts, the new item ids, the new
    garment's id, or the refusals that kept it from writing."""

    added: int = 0
    already_owned: int = 0
    issues_added: int = 0
    created: list[uuid.UUID] = field(default_factory=list)
    garment_id: uuid.UUID | None = None
    refused: list[Refusal] = field(default_factory=list)
    series_grew: list[SeriesGrew] = field(default_factory=list)
    volumes_new: list[dict[str, Any]] = field(default_factory=list)
    titles_created: list[dict[str, Any]] = field(default_factory=list)


async def commit_one(
    session: AsyncSession,
    kind_key: str,
    *,
    chosen: dict[str, Any] | None,
    payload: dict[str, Any],
    today: date,
    entry_id: uuid.UUID | None = None,
) -> SingleAdd:
    """Adds one thing from the add bar through the sitting's own row
    builders and `shelf.commit.commit_items`, so a single add writes the row a
    sitting would (AC 6): a chosen match, or a row kept as typed (no
    `chosen`). A comic series already on the shelf gains the typed issues
    by Got it's rule, as in a sitting (`issues_added`, and `series_grew`
    for its own report); one gaining nothing is `already_owned`. A collected
    book is a volume on its title (made when the match is not on the shelf or
    there is none), once per `entry_id`: the same id again writes no second
    volume. Does not commit; the caller rolls back on a refusal."""
    outcome = SingleAdd()
    kind = REGISTRY.get(kind_key)
    # A transient entry, never added to the session: the builders read it.
    entry = IntakeEntry(
        id=entry_id or uuid.uuid4(),
        kind=kind_key,
        state=S.READY,
        payload=payload,
        chosen=chosen,
    )
    if kind is None:
        outcome.refused.append(
            Refusal(entry.id, "kind", f"{kind_key} is not a kind intake knows")
        )
        return outcome
    if kind.area is IntakeArea.CLOSET:
        made = _typed_garment(kind, entry)
        if isinstance(made, Refusal):
            outcome.refused.append(made)
            return outcome
        session.add(made)
        await session.flush()
        outcome.garment_id = made.id
        outcome.added = 1
        return outcome
    entry = _placed(kind, entry)  # an unshared book has no series match
    chosen = entry.chosen
    made = _shelf_item(kind, entry)
    if isinstance(made, Refusal):
        outcome.refused.append(made)
        return outcome
    key = _key(made.model_dump())
    book = _is_comic(kind) and is_book(payload)
    typed = _typed_books(entry, made) if _is_comic(kind) else []
    if isinstance(typed, Refusal):
        outcome.refused.append(typed)
        return outcome
    # What the entry writes as volumes: its photographed book, or the books
    # Details typed. One that is written already (a second commit of the
    # entry) is not written again.
    volumes = book or bool(typed)
    ids = _volume_ids(entry, made, typed) if volumes else []
    written = await existing_volumes(session, ids) if ids else {}

    def fresh_for(item: Item | None) -> list[tuple[IntakeEntry, ItemIn, VolumePlan]]:
        return [
            (entry, made, p)
            for p in _book_plans(entry, made, item, chosen, typed)
            if (p.entry_key or entry.id) not in written
        ]

    if volumes and not fresh_for(None):
        outcome.already_owned = 1  # this entry's volumes are written already
        return outcome
    if volumes and key is None:
        # No series match: the volumes go on the title of its name when there
        # is one (made by hand, or for an earlier book), else on a new one.
        reuse = (await find_manual_titles(session, [made.title], lock=True)).get(
            title_key(made.title)
        )
        if reuse is not None:
            wrote = await _write_volumes(
                session,
                reuse,
                fresh_for(reuse),
                title_created=False,
                volumes_new=outcome.volumes_new,
                titles_created=outcome.titles_created,
            )
            if wrote:
                await sync_marks(session, reuse)
            else:
                outcome.already_owned = 1
            return outcome
    if key is not None and _is_comic(kind):
        on_shelf = (await _series_on_shelf(session, {key: _Series()})).get(key)
        if on_shelf is not None:
            issues = expand(parse_ranges(made.issues_owned))
            grew = await SeriesGrew.before_write(session, on_shelf, issues)
            gained = issues - grew.held
            if made.shelf_format is not None:
                on_shelf.shelf_format = made.shelf_format
            wrote = 0
            if volumes:
                fresh = fresh_for(on_shelf)
                grew.books_added = [
                    _typed_json(p) for _, _, p in fresh if p.source == "typed"
                ]
                wrote = await _write_volumes(
                    session,
                    on_shelf,
                    fresh,
                    title_created=False,
                    volumes_new=outcome.volumes_new,
                    titles_created=outcome.titles_created,
                )
            if gained:
                outcome.issues_added = await got_issues(
                    session, on_shelf, gained, today
                )
            elif not wrote:
                outcome.already_owned = 1
            await sync_marks(session, on_shelf)
            await grew.after_write(session)
            outcome.series_grew.append(grew)
            return outcome
    try:
        result = await commit_items(session, [made], today=today)
    except RowRefused as refused:
        outcome.refused.append(Refusal(entry.id, None, str(refused.error)))
        return outcome
    outcome.created = result.created
    outcome.added = len(result.created)
    outcome.already_owned = result.existing + result.duplicates
    if volumes:
        # The title is the row just made, or the one a second writer made
        # first (a matched series is found by its key).
        title = None
        if result.created:
            title = await session.get(Item, result.created[0])
        elif key is not None:
            title = await session.scalar(
                select(Item).where(
                    Item.external_source == key[0], Item.external_id == key[1]
                )
            )
        if title is not None and await _write_volumes(
            session,
            title,
            fresh_for(None),
            title_created=bool(result.created),
            volumes_new=outcome.volumes_new,
            titles_created=outcome.titles_created,
        ):
            await sync_marks(session, title)
    return outcome
