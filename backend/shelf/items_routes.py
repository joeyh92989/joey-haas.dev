"""CRUD for the media collection. Every route requires the admin session."""

from __future__ import annotations

import dataclasses
import logging
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime

from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    HTTPException,
    Query,
    Request,
    Response,
)
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import watch_log
from comics.domain import ISSUE_SNAPSHOT_KEYS, held_ranges, title_shape
from comics.store import load_holds_many, read_numbers_many, run_for_items, sync_marks
from core.auth import require_admin
from core.deps import get_session, get_session_factory, state_of
from core.item_helpers import (
    _apply_detail,
    _copy_fields,
    _http_error_for,
    _retag_game,
)
from db import release_transaction, rowcount, scalar_count
from formats import CopyFieldError, apply_copy_fields
from models import (
    ComicIssue,
    IntakeArea,
    IntakeEntry,
    IntakeEntryState,
    IntakeSitting,
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    PhysicalEdition,
    PickAction,
    PickEvent,
    PlaySession,
    Playthrough,
)
from shelf import playthroughs as playthroughs
from shelf.commit import (
    ALREADY_ON_SHELF,
    RowRefused,
    _require_favorite_slots,
    commit_items,
)
from shelf.enrich import (
    BULK_REFRESH_SOURCES,
    MARK_FIELDS,
    Link,
    _enrich,
    _fetch_in_batches,
    _fetch_one_by_one,
    _write_fetched,
)
from shelf.schemas import (
    NO_RUN,
    STATUS_FIELDS,
    STATUS_FIELDS_REFUSED,
    BulkDeleteOut,
    BulkIn,
    BulkOut,
    BulkSetIn,
    BulkSetOut,
    CandidateOut,
    DeleteIdsIn,
    DeletePreviewOut,
    ItemIn,
    ItemOut,
    ItemPatch,
    PastPlaythroughIn,
    PlaythroughDatesIn,
    PlaythroughOut,
    RedoOut,
    RefreshBulkOut,
    StatusIn,
    TagsBackfillOut,
    VisibilityIn,
    VisibilityOut,
)
from sources.base import (
    SourceAdapter,
    SourceError,
)
from sources.registry import adapter_for
from tags import clean_tags, game_tags

logger = logging.getLogger(__name__)


async def _write_or_conflict(
    session: AsyncSession, write: Callable[[], Awaitable[None]]
) -> None:
    """Run `write` (the session's flush or commit), answering a second item
    for the same external match with a 409 rather than a 500. Any other
    integrity error is re-raised."""
    try:
        await write()
    except IntegrityError as error:
        await session.rollback()
        if "ux_items_external" not in str(error.orig):
            raise
        raise HTTPException(status_code=409, detail=ALREADY_ON_SHELF) from None


async def _edition_format(
    session: AsyncSession, item: Item, edition_id: uuid.UUID | None
) -> str | None:
    """The format of a live registry edition of this item's game, for
    "Use registry value". 404 for an unknown or retired edition; 422 for one
    that belongs to another game or platform."""
    edition = await session.get(PhysicalEdition, edition_id) if edition_id else None
    if edition is None or edition.retired_at is not None:
        raise HTTPException(
            status_code=404, detail="No live registry edition by that id"
        )
    if (
        edition.platform_id != item.platform_id
        or item.external_source != "igdb"
        or str(edition.igdb_id) != (item.external_id or "")
    ):
        raise HTTPException(
            status_code=422, detail="That registry edition is for another game."
        )
    fmt = edition.physical_format
    return getattr(fmt, "value", fmt)


@dataclass
class ItemsDeps:
    """What the items router needs beyond the session factory.

    `registry` supplies the metadata sources. It defaults to empty so that a
    caller wanting only CRUD -- most of the existing tests -- need not build
    one; the lookup routes then answer 503, which is the truthful response for
    a deploy with no sources configured.

    `on_visibility_change` runs after a commit that hides or deletes items,
    so a cache of public reads (the site-stats page names item paths) can
    drop what it holds instead of naming a private item for up to an hour.
    """

    registry: dict[ItemType, SourceAdapter] = dataclasses.field(default_factory=dict)
    on_visibility_change: Callable[[], None] | None = None


router = APIRouter(
    prefix="/api/items",
    tags=["items"],
    dependencies=[Depends(require_admin)],
)


def get_deps(request: Request) -> ItemsDeps:
    return state_of(request, "items", "items_routes.install(app, ...)")


def install(app: FastAPI, deps: ItemsDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.items = deps
    app.include_router(router)


def _visibility_changed(deps: ItemsDeps) -> None:
    if deps.on_visibility_change is not None:
        deps.on_visibility_change()


async def _load(
    session: AsyncSession,
    item_id: uuid.UUID,
    lock: bool = False,
    refetch: bool = False,
) -> Item:
    item = await session.get(
        Item, item_id, with_for_update=lock, populate_existing=refetch
    )
    if item is None:
        raise HTTPException(status_code=404, detail="Not found")
    return item


async def _mark_excluded(session: AsyncSession, items: list[Item]) -> None:
    """Sets play_next_excluded on each item from its "never" events, and a
    comic's run summary.

    One query for the whole list. Both are plain attributes on the
    instance, not columns, so they are recomputed on every response.
    """
    if not items:
        return
    comic_ids = [i.id for i in items if i.type == ItemType.COMIC]
    holds = await load_holds_many(session, comic_ids)
    read = await read_numbers_many(session, comic_ids)
    comics = [i for i in items if i.type == ItemType.COMIC]
    runs = await run_for_items(session, comics, holds, read)
    for item in items:
        item.comic_run = (
            {
                **runs[item.id],
                **title_shape(holds[item.id], item.issues_owned),
                "issues_read": len(read[item.id]),
            }
            if item.type == ItemType.COMIC
            else None
        )
    result = await session.execute(
        select(PickEvent.item_id)
        .where(PickEvent.action == PickAction.NEVER)
        .where(PickEvent.item_id.in_([item.id for item in items]))
    )
    excluded = set(result.scalars())
    runs = await playthroughs.runs_with_journal(session, [item.id for item in items])
    for item in items:
        item.play_next_excluded = item.id in excluded
        item.playthroughs = [
            PlaythroughOut(
                number=run.number,
                started_on=run.started_on,
                finished_on=run.finished_on,
                paused_on=run.paused_on,
                outcome=run.outcome,
                journal_days=days,
                journal_minutes=minutes,
                note=run.note,
            )
            for run, days, minutes, _last in runs.get(item.id, [])
        ]


@router.get("", response_model=list[ItemOut])
async def list_items(
    session: AsyncSession = Depends(get_session),
    type: ItemType | None = Query(default=None),
    status: ItemStatus | None = Query(default=None),
) -> list[Item]:
    """Every item, newest first, optionally filtered by type and status."""
    statement = select(Item).order_by(Item.created_at.desc())
    if type is not None:
        statement = statement.where(Item.type == type)
    if status is not None:
        statement = statement.where(Item.status == status)
    result = await session.execute(statement)
    items = list(result.scalars())
    await _mark_excluded(session, items)
    return items


@router.post("", response_model=ItemOut, status_code=201)
async def create_item(
    payload: ItemIn,
    session: AsyncSession = Depends(get_session),
) -> Item:
    """Adds one item and returns it, including its generated id."""
    await _require_favorite_slots(session, int(payload.favorite))
    values = payload.model_dump()
    values.update(_copy_fields(payload.model_dump(exclude_unset=True), None))
    item = Item(**values)
    _retag_game(item)
    session.add(item)
    await _write_or_conflict(session, session.flush)
    await sync_marks(session, item)
    try:
        await playthroughs.seed_rows(session, item, playthroughs.server_today())
    except playthroughs.PlaythroughError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    await _write_or_conflict(session, session.commit)
    await session.refresh(item)
    await _mark_excluded(session, [item])
    return item


@router.post("/visibility", response_model=VisibilityOut)
async def set_visibility(
    payload: VisibilityIn,
    session: AsyncSession = Depends(get_session),
    deps: ItemsDeps = Depends(get_deps),
) -> VisibilityOut:
    """Publishes or hides items in one statement.

    A bulk route rather than a loop of PATCHes because publishing a
    collection is one decision: seventy-five sequential requests would be
    slow, and a partial failure has no useful story to tell -- "forty of
    seventy-five saved" is not something the page can act on.
    """
    statement = update(Item).values(is_public=payload.is_public)
    if payload.ids is not None:
        # Deliberately not short-circuiting on an empty list: the WHERE
        # below matches nothing, which is exactly what [] should mean.
        statement = statement.where(Item.id.in_(payload.ids))

    result = await session.execute(statement)
    await session.commit()
    _visibility_changed(deps)

    logger.info(
        "visibility: set is_public=%s on %d matched items",
        payload.is_public,
        rowcount(result),
    )
    return VisibilityOut(updated=rowcount(result))


# Declared before /{item_id}: FastAPI matches in order, and the typed id
# would answer "bulk" with a 422 rather than let it through.
@router.patch("/bulk", response_model=BulkSetOut)
async def bulk_set(
    payload: BulkSetIn,
    session: AsyncSession = Depends(get_session),
) -> BulkSetOut:
    """Applies one copy-field change to many items, all or nothing.

    Every row goes through the same rules as a single PATCH. If any row
    refuses -- a Game-Key Card cart ID set to a cartridge, say -- the whole
    request is refused naming those items, and nothing is written, so the
    selection can be corrected and sent again as it was.
    """
    changes = payload.changes.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Nothing to change.")

    result = await session.execute(select(Item).where(Item.id.in_(payload.ids)))
    rows = list(result.scalars())
    planned: list[tuple[Item, dict]] = []
    refused: list[str] = []
    for row in rows:
        try:
            planned.append((row, apply_copy_fields(changes, row)))
        except CopyFieldError as error:
            refused.append(f"{row.title} ({error})")
    if refused:
        raise HTTPException(
            status_code=422, detail=f"Couldn’t update: {'; '.join(refused)}"
        )

    for row, row_changes in planned:
        for field, value in row_changes.items():
            setattr(row, field, value)
    await session.commit()
    return BulkSetOut(updated=len(planned))


@router.post("/delete-preview", response_model=DeletePreviewOut)
async def delete_preview(
    payload: DeleteIdsIn,
    session: AsyncSession = Depends(get_session),
) -> DeletePreviewOut:
    """Read-only: counts what deleting these rows would take with them.
    Ids that match no row are ignored (the delete itself refuses them)."""
    ids = payload.ids
    found = await session.execute(
        select(Item.title).where(Item.id.in_(ids)).order_by(Item.title)
    )
    titles = list(found.scalars())

    async def count(model) -> int:
        return scalar_count(
            await session.scalar(
                select(func.count()).select_from(model).where(model.item_id.in_(ids))
            )
        )

    return DeletePreviewOut(
        items=len(titles),
        playthroughs=await count(Playthrough),
        play_sessions=await count(PlaySession),
        comic_issues=await count(ComicIssue),
        pick_events=await count(PickEvent),
        titles=titles[:3],
    )


# A POST path, not DELETE /bulk: DELETE /{item_id} would answer "bulk"
# with a 422 (see the route-order note on PATCH /bulk).
@router.post("/bulk-delete", response_model=BulkDeleteOut)
async def bulk_delete(
    payload: DeleteIdsIn,
    session: AsyncSession = Depends(get_session),
    deps: ItemsDeps = Depends(get_deps),
) -> BulkDeleteOut:
    """Deletes many items in one transaction. An unknown id is a 404
    naming it and nothing is deleted. Children go by cascade."""
    wanted = set(payload.ids)
    # Locked, so the delete hook sees a committed is_public (#1153).
    result = await session.execute(
        select(Item).where(Item.id.in_(wanted)).order_by(Item.id).with_for_update()
    )
    rows = list(result.scalars())
    missing = wanted - {row.id for row in rows}
    if missing:
        raise HTTPException(
            status_code=404,
            detail=f"No such item: {', '.join(sorted(str(i) for i in missing))}",
        )
    for row in rows:
        await session.delete(row)
    await session.commit()
    _visibility_changed(deps)
    logger.info("bulk delete: removed %d items", len(rows))
    return BulkDeleteOut(deleted=len(rows))


@router.post("/bulk", response_model=BulkOut, status_code=201)
async def create_items_bulk(
    payload: BulkIn,
    session: AsyncSession = Depends(get_session),
    deps: ItemsDeps = Depends(get_deps),
) -> BulkOut:
    """Creates many items at once through commit_items, skipping ones
    already in the collection and reporting them as duplicates."""
    try:
        result = await commit_items(
            session, payload.items, today=playthroughs.server_today()
        )
    except RowRefused as refused:
        title = payload.items[refused.index].title
        raise HTTPException(
            status_code=422, detail=f"{title}: {refused.error}"
        ) from refused
    await session.commit()
    created = result.created

    enriched = await _enrich(session, deps.registry, created)

    return BulkOut(
        created=len(created),
        skipped_duplicates=result.duplicates + result.existing,
        enriched=enriched,
        ids=created,
    )


@router.post("/tags/backfill", response_model=TagsBackfillOut)
async def backfill_tags(
    session: AsyncSession = Depends(get_session),
) -> TagsBackfillOut:
    """Works every game's tags out from the snapshot it already holds
    (no IGDB call), run once by hand after the deploy.

    Idempotent: a second run changes nothing. A game whose tags the owner
    saved (`tags_edited`) is skipped. Not a job route: signed in only.
    Answers what it did, and `by_tag` counts the public games' tags per
    group, which is what the Games page filters on."""
    games = (
        await session.scalars(select(Item).where(Item.type == ItemType.GAME))
    ).all()
    changed = skipped = 0
    by_tag: dict[str, dict[str, int]] = {}
    for game in games:
        if game.tags_edited:
            skipped += 1
        else:
            fresh = game_tags(game.source_metadata)
            if fresh != game.tags:
                game.tags = fresh
                changed += 1
        if game.is_public:
            for entry in game.tags:
                group = by_tag.setdefault(entry["group"], {})
                group[entry["tag"]] = group.get(entry["tag"], 0) + 1
    await session.commit()
    return TagsBackfillOut(
        games=len(games),
        changed=changed,
        skipped_edited=skipped,
        untagged=sum(1 for game in games if not game.tags),
        by_tag=by_tag,
    )


# Declared before /{item_id}/refresh-metadata, for the same ordering reason
# as /search-metadata below.
@router.post("/refresh-metadata/bulk", response_model=RefreshBulkOut)
async def refresh_metadata_bulk(
    type: ItemType = Query(),
    factory: async_sessionmaker[AsyncSession] = Depends(get_session_factory),
    deps: ItemsDeps = Depends(get_deps),
) -> RefreshBulkOut:
    """Re-fetches every linked game, comic or movie.

    Games go in batches through IGDB's fetch_many; comics and movies one
    fetch per item, since their sources have no batched call. A failed
    request is counted and the rest still land, so one bad answer never
    costs the whole refresh. A comic keeps its pull-list issue snapshot
    (`_apply_detail`). Synchronous: a shelf is a handful of requests, and
    Comic Vine's one-a-second throttle makes comics the slow part.
    """
    source_name = BULK_REFRESH_SOURCES.get(type)
    if source_name is None:
        raise HTTPException(
            status_code=422,
            detail="Only games, comics and movies can be refreshed in bulk.",
        )
    try:
        adapter = adapter_for(deps.registry, type)
    except SourceError as error:
        raise _http_error_for(error) from error

    # Read phase: its own short session, closed before any source request.
    async with factory() as read_session:
        result = await read_session.execute(
            select(Item)
            .where(Item.type == type, Item.external_source == source_name)
            .where(Item.external_id.is_not(None))
            .order_by(Item.created_at)
        )
        targets = [
            (row.id, Link(row.type, row.external_source, row.external_id))
            for row in result.scalars()
            if row.external_id is not None
        ]

    if type is ItemType.GAME:
        fetched, skipped, failed = await _fetch_in_batches(adapter, targets)
    else:
        fetched, skipped, failed = await _fetch_one_by_one(adapter, targets)
    # Write phase: a fresh session, opened after the last request.
    async with factory() as session:
        updated = await _write_fetched(
            session, fetched, backfill_platform=type is ItemType.GAME
        )
        await session.commit()
    # A row relinked or deleted meanwhile was fetched but not written.
    skipped += len(fetched) - updated

    logger.info(
        "bulk refresh: %s updated, %s skipped, %s failed", updated, skipped, failed
    )
    return RefreshBulkOut(updated=updated, skipped=skipped, failed=failed)


# Declared before /{item_id}. FastAPI matches in declaration order and
# {item_id} is typed uuid.UUID, so a later /search-metadata would be
# swallowed by it and answered 422 instead of reaching the picker.
@router.get("/search-metadata", response_model=list[CandidateOut])
async def search_metadata(
    type: ItemType = Query(),
    query: str = Query(min_length=1, max_length=200),
    year: int | None = Query(default=None, ge=1880, le=2100),
    deps: ItemsDeps = Depends(get_deps),
) -> list[CandidateOut]:
    """Candidate external records for a title.

    A server-side proxy rather than a call from the browser: the source
    credentials live here and must stay here.
    """
    try:
        adapter = adapter_for(deps.registry, type)
        results = await adapter.search(query, year)
    except SourceError as error:
        raise _http_error_for(error) from error

    return [
        CandidateOut(
            external_source=adapter.source_name,
            external_id=result.external_id,
            title=result.title,
            year=result.year,
            thumbnail_url=result.thumbnail_url,
        )
        for result in results
    ]


@router.post("/{item_id}/refresh-metadata", response_model=ItemOut)
async def refresh_metadata(
    item_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    deps: ItemsDeps = Depends(get_deps),
) -> Item:
    """Re-fetches the linked source record for one item.

    The title is deliberately left alone. The picker prefills it and the
    owner may have edited it since, so overwriting on refresh would be
    data loss rather than a refresh.
    """
    item = await _load(session, item_id)
    if not item.external_source or not item.external_id:
        raise HTTPException(
            status_code=409, detail="This item is not linked to a source"
        )
    link = Link(item.type, item.external_source, item.external_id)
    # No transaction across the source request (#942).
    await release_transaction(session)

    try:
        adapter = adapter_for(deps.registry, link.type)
        detail = await adapter.fetch(link.external_id)
    except SourceError as error:
        raise _http_error_for(error) from error

    item = await _load(session, item_id, lock=True, refetch=True)
    if not link.holds_for(item):
        raise HTTPException(
            status_code=409, detail="This item was relinked meanwhile; try again"
        )
    _apply_detail(item, detail)
    await session.commit()
    await session.refresh(item)
    await _mark_excluded(session, [item])
    return item


@router.get("/{item_id}", response_model=ItemOut)
async def get_item(
    item_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
) -> Item:
    """One item, or 404."""
    item = await _load(session, item_id)
    await _mark_excluded(session, [item])
    return item


@router.patch("/{item_id}", response_model=ItemOut)
async def update_item(
    item_id: uuid.UUID,
    payload: ItemPatch,
    session: AsyncSession = Depends(get_session),
    deps: ItemsDeps = Depends(get_deps),
) -> Item:
    """Partial update. Fields absent from the body are left alone."""
    body = payload.model_dump(exclude_unset=True)
    if any(field in body for field in STATUS_FIELDS):
        raise HTTPException(status_code=422, detail=STATUS_FIELDS_REFUSED)
    # A write that touches what the issue marks derive from takes the row
    # lock the mark route takes, so it can't interleave with a tap. An
    # owned_format change takes it too: it can link or unlink a log title, and
    # the item's lock comes before the title's.
    locked = MARK_FIELDS | {"type", "owned_format"}
    item = await _load(session, item_id, lock=bool(locked & body.keys()))
    if "edition_id" in body:
        body["edition_format"] = await _edition_format(
            session, item, body["edition_id"]
        )
    given_tags = body.pop("tags", None)
    held = None
    if item.type == ItemType.COMIC and (
        "issues_owned" in body or "issues_skipped" in body
    ):
        held = held_ranges((await load_holds_many(session, [item.id]))[item.id])
    changes = _copy_fields(body, item, held)
    if given_tags is not None:
        try:
            changes["tags"] = clean_tags(
                (changes.get("type") or item.type).value, given_tags
            )
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        changes["tags_edited"] = True
        changes["tag_attempts"] = 0
    elif "type" in changes and changes["type"] != item.type:
        # The old type's tags mean nothing to the new one: a game is
        # worked out again from its snapshot, any other type starts bare.
        changes["tags_edited"] = False
        changes["tags"] = (
            game_tags(item.source_metadata) if changes["type"] == ItemType.GAME else []
        )
    if changes.get("favorite") is True and not item.favorite:
        await _require_favorite_slots(session, 1)
    relinked = any(
        field in changes and changes[field] != getattr(item, field)
        for field in ("external_source", "external_id")
    )
    # Looked up before the fields are set: a query autoflushes, and a
    # colliding re-link must reach _write_or_conflict as a 409, not a 500.
    retyped = changes.get("type", item.type) != item.type
    wanted = "owned_format" in changes and changes["owned_format"] == OwnedFormat.NONE
    was_wanted = item.owned_format == OwnedFormat.NONE
    if item.type == ItemType.MOVIE and (retyped or wanted):
        # A film retyped away, or back on the want list (#1277), leaves the
        # watch log; its watches stay.
        # Private before or after this same patch: its title must not turn
        # public when the link breaks (#1153).
        await watch_log.unlink_item(
            session,
            item,
            private=not (item.is_public and changes.get("is_public", item.is_public)),
        )
    watch_title = (
        await watch_log.title_for_item(session, item) if "rating" in changes else None
    )
    for field, value in changes.items():
        setattr(item, field, value)
    if watch_title is not None:
        # A film linked to the watch log has one rating, kept by watch_log
        # on the title and the item together (#1061).
        await _write_or_conflict(session, session.flush)
        await watch_log.set_rating(session, watch_title, item.rating)
    if MARK_FIELDS & changes.keys() or "type" in changes:
        # Flushed through the conflict rule first, so a re-link onto a
        # match another row holds is a 409, as for any other write.
        await _write_or_conflict(session, session.flush)
        # An explicit read_to marks every owned issue up to it read.
        await sync_marks(session, item, from_read_to="read_to" in changes)
    if relinked and item.source_metadata:
        # A comic's issue snapshot belongs to the volume it was fetched
        # for; _apply_detail keeps it across a refresh, so a re-link has
        # to drop it or the new volume shows the old one's issues.
        item.source_metadata = {
            key: value
            for key, value in item.source_metadata.items()
            if key not in ISSUE_SNAPSHOT_KEYS
        }
    if was_wanted and watch_log.tmdb_movie_id(item) is not None:
        # A want-list film that is now owned joins the watch log (#1277).
        # Last, and flushed first: `link` reloads the item from the database.
        await _write_or_conflict(session, session.flush)
        try:
            linked = await watch_log.link_owned_item(session, item)
        except (watch_log.WatchLogError, playthroughs.PlaythroughError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        if linked is not None and "rating" in changes:
            # `link` wrote the title's rating; this patch's is newer.
            await watch_log.set_rating(session, linked, changes["rating"])
    await _write_or_conflict(session, session.commit)
    if "is_public" in payload.model_fields_set:
        _visibility_changed(deps)
    await session.refresh(item)
    await _mark_excluded(session, [item])
    return item


@router.post("/{item_id}/pin", response_model=ItemOut)
async def pin_item(
    item_id: uuid.UUID,
    today: date | None = Query(
        None,
        description="The owner's local date (localToday()), which dates "
        "the run the pin opens; the server's UTC date when absent.",
    ),
    session: AsyncSession = Depends(get_session),
) -> Item:
    """Commits to a game: Up next.

    One transaction: any other pin is cleared, this game is pinned and
    marked in progress (started today unless a start date exists), and a
    pinned event is recorded. A route of its own rather than a PATCH field,
    because it changes another row and writes an event.
    """
    server_today = playthroughs.server_today()
    if today is not None:
        # The status route dates its moves the same way, so the
        # misclick rule's "started today" compares like with like.
        try:
            playthroughs.check_today(today, server_today)
        except playthroughs.PlaythroughError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
    item = await _load(session, item_id)
    if item.owned_format == OwnedFormat.NONE:
        raise HTTPException(
            status_code=422,
            detail="Up next is for games you own; this one is on the want list.",
        )
    await session.execute(
        update(Item)
        .where(Item.pinned_at.is_not(None), Item.id != item_id)
        .values(pinned_at=None)
    )
    item.pinned_at = datetime.now(UTC)
    await playthroughs.apply_status(
        session, item, ItemStatus.ACTIVE, today or server_today
    )
    session.add(PickEvent(item_id=item_id, action=PickAction.PINNED))
    await session.commit()
    await session.refresh(item)
    await _mark_excluded(session, [item])
    logger.info("pinned %s as up next", item_id)
    return item


async def _respond(session: AsyncSession, item: Item) -> Item:
    await session.commit()
    await session.refresh(item)
    await _mark_excluded(session, [item])
    return item


def _refused(error: playthroughs.PlaythroughError) -> HTTPException:
    return HTTPException(status_code=422, detail=str(error))


@router.post("/{item_id}/status", response_model=ItemOut)
async def set_status(
    item_id: uuid.UUID,
    payload: StatusIn,
    session: AsyncSession = Depends(get_session),
) -> Item:
    """Moves the item to a status, writing its playthroughs.

    The one way a status changes after creation (playthroughs.py). The
    client's `today` dates the move, so a late-evening finish lands on
    the owner's day, within a day of the server's; `on` backdates a
    Wrap up to earlier in the week, and `note` is its one line.
    """
    try:
        playthroughs.check_today(payload.today, playthroughs.server_today())
    except playthroughs.PlaythroughError as error:
        raise _refused(error) from error
    item = await _load(session, item_id, lock=True)
    # A film linked to the watch log moves through watch_log, which logs
    # the run a finish writes (#1061); everything else as before.
    title = await watch_log.title_for_item(session, item)
    if title is not None:
        # Lock order everywhere: the item, then its title (#1062).
        title = await watch_log.lock_title_row(session, title)
    try:
        if title is not None:
            await watch_log.item_status(
                session,
                item,
                title,
                payload.status,
                payload.today,
                on=payload.on,
                note=payload.note,
            )
        else:
            await playthroughs.apply_status(
                session,
                item,
                payload.status,
                payload.today,
                on=payload.on,
                note=payload.note,
            )
    except playthroughs.PlaythroughError as error:
        raise _refused(error) from error
    return await _respond(session, item)


@router.post("/{item_id}/playthroughs", response_model=ItemOut, status_code=201)
async def add_playthrough(
    item_id: uuid.UUID,
    payload: PastPlaythroughIn,
    session: AsyncSession = Depends(get_session),
) -> Item:
    """Records a past finished run, numbered below any open one."""
    item = await _load(session, item_id, lock=True)
    title = await watch_log.title_for_item(session, item)
    if title is not None:
        # Lock order everywhere: the item, then its title (#1062).
        title = await watch_log.lock_title_row(session, title)
    try:
        if title is not None:
            await watch_log.item_add_past(
                session, item, title, payload.started_on, payload.finished_on
            )
        else:
            await playthroughs.add_past(
                session, item, payload.started_on, payload.finished_on
            )
    except playthroughs.PlaythroughError as error:
        raise _refused(error) from error
    return await _respond(session, item)


@router.patch("/{item_id}/playthroughs/{number}", response_model=ItemOut)
async def edit_playthrough(
    item_id: uuid.UUID,
    number: int,
    payload: PlaythroughDatesIn,
    session: AsyncSession = Depends(get_session),
) -> Item:
    """Corrects a run's dates. Its outcome changes only by status."""
    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Nothing to change.")
    item = await _load(session, item_id, lock=True)
    title = await watch_log.title_for_item(session, item)
    if title is not None:
        # Lock order everywhere: the item, then its title (#1062).
        title = await watch_log.lock_title_row(session, title)
    try:
        if title is not None:
            await watch_log.item_edit_dates(session, item, title, number, changes)
        else:
            await playthroughs.edit_dates(session, item, number, changes)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=NO_RUN) from error
    except playthroughs.PlaythroughError as error:
        raise _refused(error) from error
    return await _respond(session, item)


@router.delete("/{item_id}/playthroughs/{number}", response_model=ItemOut)
async def delete_playthrough(
    item_id: uuid.UUID,
    number: int,
    session: AsyncSession = Depends(get_session),
) -> Item:
    """Deletes a closed run. Numbers are history: none is renumbered."""
    item = await _load(session, item_id, lock=True)
    title = await watch_log.title_for_item(session, item)
    if title is not None:
        # Lock order everywhere: the item, then its title (#1062).
        title = await watch_log.lock_title_row(session, title)
    try:
        if title is not None:
            await watch_log.item_delete_run(session, item, number)
        else:
            await playthroughs.delete_run(session, item, number)
    except LookupError as error:
        raise HTTPException(status_code=404, detail=NO_RUN) from error
    except playthroughs.PlaythroughError as error:
        raise _refused(error) from error
    return await _respond(session, item)


@router.delete("/{item_id}/pin", response_model=ItemOut)
async def unpin_item(
    item_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
) -> Item:
    """Clears Up next. The game keeps its status and start date."""
    item = await _load(session, item_id)
    item.pinned_at = None
    await session.commit()
    await session.refresh(item)
    await _mark_excluded(session, [item])
    return item


@router.post("/{item_id}/redo", response_model=RedoOut)
async def redo_item(
    item_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    deps: ItemsDeps = Depends(get_deps),
) -> RedoOut:
    """Sends a row back through intake: one entry, asking for a check,
    in the newest shelf sitting of the item's kind (or a new one), and
    the item is deleted, all in one transaction. The entry carries the
    item's title and external match so it can be kept or changed."""
    # Locked, so the delete hook sees a committed is_public (#1153).
    item = await _load(session, item_id, lock=True)
    kind = item.type.value
    sitting = (
        await session.scalars(
            select(IntakeSitting)
            .where(IntakeSitting.area == IntakeArea.SHELF)
            .where(IntakeSitting.kind == kind)
            .order_by(IntakeSitting.updated_at.desc(), IntakeSitting.id)
            .limit(1)
        )
    ).first()
    if sitting is None:
        sitting = IntakeSitting(area=IntakeArea.SHELF, kind=kind)
        session.add(sitting)
    # Open on Check, where the entry waits, and move the sitting to the
    # front so the next redo lands beside this one.
    sitting.step = "check"
    sitting.updated_at = func.now()
    chosen = None
    candidates: list[dict] = []
    if item.external_source and item.external_id:
        chosen = {
            "title": item.title,
            "external_source": item.external_source,
            "external_id": item.external_id,
            "year": item.year,
            "cover_url": item.cover_url,
            "creator": item.creator,
        }
        # Check builds its options from `candidates`, so the old match is
        # listed there too, in the importer's candidate shape.
        candidates = [{**chosen, "thumbnail_url": item.cover_url}]
    await session.flush()
    entry = IntakeEntry(
        sitting_id=sitting.id,
        kind=kind,
        state=IntakeEntryState.CHECK,
        payload={
            "detected_title": item.title,
            "detected_year": item.year,
            "reason": "Sent back to match again",
        },
        chosen=chosen,
        candidates=candidates,
    )
    session.add(entry)
    await session.delete(item)
    await session.commit()
    _visibility_changed(deps)
    return RedoOut(sitting_id=sitting.id, entry_id=entry.id)


# response_model=None: a bare 204 with no body.
@router.delete("/{item_id}", status_code=204, response_model=None)
async def delete_item(
    item_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    deps: ItemsDeps = Depends(get_deps),
) -> Response:
    """Removes one item, or 404 if it never existed."""
    # Locked, so the delete hook sees a committed is_public (#1153).
    item = await _load(session, item_id, lock=True)
    await session.delete(item)
    await session.commit()
    _visibility_changed(deps)
    return Response(status_code=204)
