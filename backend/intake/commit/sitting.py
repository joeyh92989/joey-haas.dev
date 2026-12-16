from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from comics.domain import (
    expand,
    parse_ranges,
    union,
)
from comics.routes import got_issues
from comics.store import sync_marks
from db import scalar_count
from intake.commit.comics import (
    _book_plans,
    _Loose,
    _made_titles,
    _Series,
    _series_on_shelf,
    _typed_books,
    _typed_json,
    _typed_of,
    _volume_ids,
    _with_issues,
    _write_volumes,
)
from intake.commit.rows import (
    SeedGarment,
    _is_comic,
    _key,
    _placed,
    _seed_garment,
    _seed_record,
    _shelf_item,
    _typed_garment,
    _unchosen_colour,
    is_seed,
    shelf_row,
)
from intake.commit.types import (
    KEPT,
    WAITING_PHOTOS,
    WRITTEN,
    NothingToAdd,
    PhotosStillWaiting,
    Refusal,
    S,
    SeriesGrew,
    SittingCommit,
    SittingGone,
)
from intake.kinds import REGISTRY
from intake.link_import import entry_key as link_key
from intake.link_import import is_link
from intake.seed_import import imported_keys, take_summary
from intake.volume_plan import (
    existing_volumes,
    find_manual_titles,
    is_book,
    title_key,
)
from models import (
    Garment,
    IntakeArea,
    IntakeEntry,
    IntakePhoto,
    IntakePhotoState,
    IntakeSitting,
    Item,
)
from shelf.commit import CommitResult, RowRefused, commit_items
from shelf.schemas import ItemIn


@dataclass
class _Plan:
    """What the entries classify into: the rows and garments to write, the
    comic series and loose book titles to plan, in the order met."""

    rows: list[ItemIn] = field(default_factory=list)
    row_entries: list[IntakeEntry] = field(default_factory=list)
    garments: list[Garment] = field(default_factory=list)
    seeds: list[SeedGarment] = field(default_factory=list)
    series: dict[tuple[str, str], _Series] = field(default_factory=dict)
    unmatched: dict[str, _Loose] = field(default_factory=dict)


@dataclass
class _SeriesPlan:
    """What planning the series decided: the shelf's titles, each series with
    its title and issues, and the issues each existing title gains."""

    on_shelf: dict[tuple[str, str], Item]
    plans: list[tuple[_Series, Item | None, set[int]]]
    gains: list[tuple[Item, set[int]]]


async def _load_sitting_and_counts(
    session: AsyncSession, sitting_id: uuid.UUID
) -> tuple[IntakeSitting, list[IntakeEntry], list[IntakeEntry], int]:
    """Locks the sitting and reads its entries and waiting photos; raises
    SittingGone, PhotosStillWaiting or NothingToAdd. Returns the sitting, its
    entries, the kept ones and the count of photos still waiting."""
    sitting = await session.scalar(
        select(IntakeSitting).where(IntakeSitting.id == sitting_id).with_for_update()
    )
    if sitting is None:
        raise SittingGone
    entries = (
        await session.scalars(
            select(IntakeEntry)
            .where(IntakeEntry.sitting_id == sitting_id)
            .order_by(IntakeEntry.created_at, IntakeEntry.id)
        )
    ).all()
    kept = [entry for entry in entries if entry.state in KEPT]
    photos_waiting = scalar_count(
        await session.scalar(
            select(func.count())
            .select_from(IntakePhoto)
            .where(
                IntakePhoto.sitting_id == sitting_id,
                IntakePhoto.state.in_(WAITING_PHOTOS),
            )
        )
    )
    if len(kept) == len(entries):
        if photos_waiting:
            raise PhotosStillWaiting
        if kept:
            raise NothingToAdd
    return sitting, list(entries), kept, photos_waiting


async def _open_outcome(
    session: AsyncSession,
    sitting_id: uuid.UUID,
    kept: list[IntakeEntry],
    photos_waiting: int,
) -> SittingCommit:
    outcome = SittingCommit(skipped_kept=len(kept), photos_waiting=photos_waiting)
    outcome.photos_empty = scalar_count(
        await session.scalar(
            select(func.count())
            .select_from(IntakePhoto)
            .where(
                IntakePhoto.sitting_id == sitting_id,
                IntakePhoto.state == IntakePhotoState.EMPTY,
            )
        )
    )
    return outcome


def _count_owned(
    entries: list[IntakeEntry], outcome: SittingCommit
) -> set[tuple[str, str]]:
    # A title marked owned on two photos is one title already on the shelf.
    # A comic series is settled with the sitting's other issues of it below.
    owned_keys: set[tuple[str, str]] = set()
    for entry in entries:
        if entry.state is not S.OWNED:
            continue
        kind = REGISTRY.get(entry.kind)
        key = _key(shelf_row(kind, _placed(kind, entry))) if kind else None
        if key is not None and _is_comic(kind):
            continue
        if key is None:
            outcome.already_owned += 1
        elif key not in owned_keys:
            owned_keys.add(key)
            outcome.already_owned += 1
    return owned_keys


async def _classify_entries(
    session: AsyncSession,
    entries: list[IntakeEntry],
    owned_keys: set[tuple[str, str]],
    outcome: SittingCommit,
) -> _Plan:
    plan = _Plan()
    rows = plan.rows
    row_entries = plan.row_entries
    garments = plan.garments
    seeds = plan.seeds
    series = plan.series
    unmatched = plan.unmatched
    # Held photos of the sitting's seed entries, and the pieces already
    # imported since the file was read (another sitting committed first).
    seed_photo_ids = [
        entry.photo_id for entry in entries if is_seed(entry) and entry.photo_id
    ]
    seed_photos = {}
    if seed_photo_ids:
        seed_photos = {
            photo.id: photo
            for photo in (
                await session.execute(
                    select(
                        IntakePhoto.id,
                        IntakePhoto.thumb_webp,
                        IntakePhoto.width,
                        IntakePhoto.height,
                    ).where(IntakePhoto.id.in_(seed_photo_ids))
                )
            ).all()
        }
    seed_sources = {
        record[1]
        for entry in entries
        if is_seed(entry)
        and entry.state in WRITTEN
        and not isinstance(record := _seed_record(entry), str)
    }
    imported = await imported_keys(session, seed_sources)
    seed_seen: set[str | None] = set()
    now = datetime.now(UTC)
    seen: set[tuple[str, str]] = set()
    for entry in entries:
        kind = REGISTRY.get(entry.kind)
        owned_comic = entry.state is S.OWNED and _is_comic(kind)
        if entry.state not in WRITTEN and not owned_comic:
            continue
        if kind is None:
            outcome.refused.append(
                Refusal(entry.id, "kind", f"{entry.kind} is not a kind intake knows")
            )
            continue
        if kind.area is IntakeArea.CLOSET:
            if entry.garment_id is not None:
                outcome.added += 1  # made real on upload; nothing to flip
                continue
            if is_seed(entry):
                record = _seed_record(entry)
                seed_key = None if isinstance(record, str) else record[0].get("key")
                if is_link(entry):
                    unchosen = _unchosen_colour(entry)
                    if unchosen is not None:
                        outcome.refused.append(unchosen)
                        continue
                    # The size is part of the key, and Check may have changed it.
                    seed_key = link_key(entry.payload)
                if seed_key is not None and (
                    seed_key in imported or seed_key in seed_seen
                ):
                    outcome.already_owned += 1  # imported since it was read
                    continue
                seed_seen.add(seed_key)
                made = _seed_garment(kind, entry, seed_photos.get(entry.photo_id), now)
                if isinstance(made, Refusal):
                    outcome.refused.append(made)
                else:
                    seeds.append(made)
                    if made.image is None:
                        outcome.images_missing += 1
                continue
            made = _typed_garment(kind, entry)
            if isinstance(made, Refusal):
                outcome.refused.append(made)
            else:
                garments.append(made)
            continue
        entry = _placed(kind, entry)  # an unshared book has no series match
        made = _shelf_item(kind, entry)
        if isinstance(made, Refusal):
            outcome.refused.append(made)
            continue
        key = _key(made.model_dump())
        typed = _typed_books(entry, made) if _is_comic(kind) else []
        if isinstance(typed, Refusal):
            outcome.refused.append(typed)
            continue
        if key is not None and _is_comic(kind):
            # Every photo of one series is one row: its issues are joined.
            found = series.setdefault(key, _Series())
            found.issues.append(made.issues_owned)
            if found.shelf_format is None and not owned_comic:
                found.shelf_format = made.shelf_format
                found.shelf_derived = (
                    made.shelf_format is not None
                    and "shelf_format" not in (entry.payload or {})
                )
            if is_book(entry.payload) or typed:
                found.books.append((entry, made))
            if found.row is None and not owned_comic:
                found.row, found.entry = made, entry
            continue
        if key is None and _is_comic(kind) and (is_book(entry.payload) or typed):
            # A collected book with no series match is a title of its own;
            # books of one name share it (a line). So are the books Details
            # typed for a comic kept as typed.
            if owned_comic:
                continue  # marked owned: counted above, nothing to write
            loose = unmatched.setdefault(title_key(made.title), _Loose(made, entry))
            loose.books.append((entry, made))
            continue
        if key in owned_keys:
            continue  # counted once, as already owned
        if key is not None:
            if key in seen:
                continue  # the same title on a second photo: counted once
            seen.add(key)
        rows.append(made)
        row_entries.append(entry)
    return plan


async def _plan_series(
    session: AsyncSession, plan: _Plan, outcome: SittingCommit
) -> _SeriesPlan:
    rows = plan.rows
    row_entries = plan.row_entries
    series = plan.series
    unmatched = plan.unmatched
    on_shelf = await _series_on_shelf(session, series)
    # A collected book is a volume of its own, one per intake entry: the same
    # issues in two books are two books. An entry whose volume exists (a
    # second commit of it) writes nothing more.
    every_book = [b for f in series.values() for b in f.books] + [
        b for loose in unmatched.values() for b in loose.books
    ]
    written = await existing_volumes(
        session,
        [i for e, made in every_book for i in _volume_ids(e, made, _typed_of(e, made))],
    )

    def plan_books(books, item):
        return [
            (e, made, plan)
            for e, made in books
            for plan in _book_plans(e, made, item, e.chosen, _typed_of(e, made))
            if (plan.entry_key or e.id) not in written
        ]

    reused = await find_manual_titles(
        session, [loose.row.title for loose in unmatched.values()], lock=True
    )
    for name, loose in unmatched.items():
        loose.item = reused.get(name)
        loose.fresh = plan_books(loose.books, loose.item)
        if not loose.fresh:
            outcome.already_owned += 1
            continue
    # Plan every series' volumes first (typed books are checked above): a
    # refusal anywhere leaves every item untouched.
    plans: list[tuple[_Series, Item | None, set[int]]] = []
    for key, found in series.items():
        item = on_shelf.get(key)
        found.fresh = plan_books(found.books, item)
        issues = expand(parse_ranges(union(*found.issues)))
        plans.append((found, item, issues))

    gains: list[tuple[Item, set[int]]] = []
    for found, item, issues in plans:
        if item is None and found.row is None and found.fresh:
            # Every other entry was marked owned and the series has gone
            # since: its book makes it.
            found.entry, found.row = found.fresh[0][0], found.fresh[0][1]
        if item is not None:
            grew = await SeriesGrew.before_write(session, item, issues)
            # What the typed issues add is judged against the volumes the
            # title had, so they are written loose exactly as typed (as in
            # `commit_one`).
            gained = issues - grew.held
            grew.books_added = [
                _typed_json(p) for _, _, p in found.fresh if p.source == "typed"
            ]
            outcome.series_grew.append(grew)
            # What Details set wins; what a collected book implies only
            # fills a format the series has not got.
            if found.shelf_format is not None and (
                not found.shelf_derived or item.shelf_format is None
            ):
                item.shelf_format = found.shelf_format
            if gained:
                gains.append((item, gained))
            elif not found.fresh:
                outcome.already_owned += 1
        elif found.row is None or found.entry is None:
            # (`entry` is set with `row`; the test only narrows it.)
            # Marked owned, but the row has gone since: written as before,
            # which is not at all.
            outcome.already_owned += 1
        else:
            new_row = _with_issues(found.row, issues)
            if found.shelf_format is not None:
                # The first entry that has one, as for an existing series.
                new_row = new_row.model_copy(
                    update={"shelf_format": found.shelf_format}
                )
            if issues or found.fresh:
                outcome.series_new.append(
                    {
                        "title": new_row.title,
                        "external_source": new_row.external_source,
                        "external_id": new_row.external_id,
                        "cover_url": new_row.cover_url,
                        "issues": sorted(issues),
                        "books": [
                            _typed_json(p)
                            for _, _, p in found.fresh
                            if p.source == "typed"
                        ],
                        "volumes": [
                            {"label": p.label, "kind": p.kind}
                            for _, _, p in found.fresh
                        ],
                    }
                )
            rows.append(new_row)
            row_entries.append(found.entry)
    return _SeriesPlan(on_shelf, plans, gains)


async def _make_loose_titles(
    session: AsyncSession,
    plan: _Plan,
    outcome: SittingCommit,
    today: date,
) -> list[uuid.UUID] | None:
    """None when a title was refused (the refusal is on the outcome)."""
    unmatched = plan.unmatched
    # A title for each group of books with no title to reuse, made one by
    # one so each is known by the id it was given, never by its name.
    loose_made: list[uuid.UUID] = []
    for loose in unmatched.values():
        if loose.fresh and loose.item is None:
            try:
                one = await commit_items(session, [loose.row], today=today)
            except RowRefused as refused:
                outcome.refused.append(
                    Refusal(loose.entry.id, None, str(refused.error))
                )
                return None
            loose_made += one.created
            loose.item = await session.get(Item, one.created[0])
    return loose_made


async def _commit_rows(
    session: AsyncSession,
    plan: _Plan,
    outcome: SittingCommit,
    today: date,
) -> CommitResult | None:
    """None when a row was refused (the refusal is on the outcome)."""
    try:
        result = await commit_items(session, plan.rows, today=today)
    except RowRefused as refused:
        outcome.refused.append(
            Refusal(plan.row_entries[refused.index].id, None, str(refused.error))
        )
        return None
    return result


async def _write_all(
    session: AsyncSession,
    sitting_id: uuid.UUID,
    plan: _Plan,
    planned: _SeriesPlan,
    result: CommitResult,
    loose_made: list[uuid.UUID],
    outcome: SittingCommit,
    today: date,
) -> None:
    garments = plan.garments
    seeds = plan.seeds
    series = plan.series
    unmatched = plan.unmatched
    on_shelf = planned.on_shelf
    plans = planned.plans
    gains = planned.gains
    session.add_all(garments)
    if seeds:
        session.add_all([made.garment for made in seeds])
        await session.flush()  # the garments exist before their products
        session.add_all([made.product for made in seeds])
        session.add_all([made.image for made in seeds if made.image is not None])
        # The held photos have moved to the garments.
        await session.execute(
            delete(IntakePhoto).where(
                IntakePhoto.id.in_(
                    [made.photo_id for made in seeds if made.photo_id is not None]
                )
            )
        )
    outcome.file_import = await take_summary(session, sitting_id)
    for item, gained in gains:
        outcome.issues_added += await got_issues(session, item, gained, today)
    # The volumes go on titles now all exist: the shelf's own (locked above),
    # the series just made, and the titles made for books with no match.
    made_ids = set(result.created) | set(loose_made)
    synced = {item.id: item for _, item, _ in plans if item is not None}
    new_titles = await _made_titles(session, series, on_shelf)
    new_titles += [
        (loose.item, loose.fresh)
        for loose in unmatched.values()
        if loose.fresh and loose.item is not None
    ]
    targets: list[tuple[Item, list]] = [
        (item, found.fresh)
        for key, found in series.items()
        if found.fresh and (item := on_shelf.get(key)) is not None
    ]
    targets += new_titles
    for item, fresh in sorted(targets, key=lambda t: str(t[0].id)):
        if await _write_volumes(
            session,
            item,
            fresh,
            title_created=item.id in made_ids,
            volumes_new=outcome.volumes_new,
            titles_created=outcome.titles_created,
        ):
            synced[item.id] = item
    for item_id in sorted(synced, key=str):
        await sync_marks(session, synced[item_id])
    await SeriesGrew.after_write_many(session, outcome.series_grew)
    outcome.created = [*result.created, *loose_made]
    outcome.added += len(outcome.created) + len(garments) + len(seeds)
    outcome.already_owned += result.existing


async def _cleanup(
    session: AsyncSession,
    sitting: IntakeSitting,
    kept: list[IntakeEntry],
    photos_waiting: int,
) -> None:
    sitting_id = sitting.id
    if kept or photos_waiting:
        await session.execute(
            delete(IntakeEntry).where(
                IntakeEntry.sitting_id == sitting_id,
                IntakeEntry.state.not_in(KEPT),
            )
        )
    else:
        await session.delete(sitting)


async def commit_sitting(
    session: AsyncSession, sitting_id: uuid.UUID, *, today: date
) -> SittingCommit:
    """Writes the sitting's entries; see the module docstring. Does not
    commit: the caller commits, or rolls back when `refused` is not empty.

    The sitting row is locked first, so a second device committing at the
    same moment waits, then finds it gone (SittingGone). NothingToAdd when
    only entries still to check remain; PhotosStillWaiting when no entry is
    left to settle while photos still wait to be read.
    """
    sitting, entries, kept, photos_waiting = await _load_sitting_and_counts(
        session, sitting_id
    )
    outcome = await _open_outcome(session, sitting_id, kept, photos_waiting)
    owned_keys = _count_owned(entries, outcome)
    plan = await _classify_entries(session, entries, owned_keys, outcome)
    if outcome.refused:
        return outcome
    planned = await _plan_series(session, plan, outcome)
    if outcome.refused:
        return outcome
    loose_made = await _make_loose_titles(session, plan, outcome, today)
    if loose_made is None:
        return outcome
    result = await _commit_rows(session, plan, outcome, today)
    if result is None:
        return outcome
    await _write_all(
        session, sitting_id, plan, planned, result, loose_made, outcome, today
    )
    await _cleanup(session, sitting, kept, photos_waiting)
    return outcome
