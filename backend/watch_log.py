"""The watch log's one writer (#1061, spike #934).

The only module that writes `watches` and `watch_titles` (rating, link;
there is no state writer yet). For a film linked to a disc item it keeps the
item in step in the same transaction, through `playthroughs`:

- A finished watch is a finished run. The first finish moves the item with
  `apply_status(FINISHED)`; a rewatch of an item already finished adds a past
  run with `add_past`, because moving to the status the item already has
  changes nothing and `times_completed` would never count it. Either way the
  watch row keeps the run's id (`playthrough_id`), so a date edit moves the
  watch and deleting the run deletes it. Deleting the disc keeps the watches:
  the key is `SET NULL`.
- A stopped watch (`minutes_in` set) is a log row only and leaves the item
  alone. A title has at most one, and the next finish closes that row.
- A logged finish is a recorded sitting, never a misclick: `apply_status` is
  called with `undo_misclick=False`.
- A title's `snapshot` is filled from stored data alone (#1283): the disc's
  TMDB `source_metadata` (only while the disc is still matched to the title's
  film), then the `streaming_pool` snapshot over it, both over what the title
  holds (`fill_snapshot`, `fill_snapshots`). No key is removed, an empty value
  never overwrites, and nothing calls TMDB. It is never public.
- A link never copies a private title's rating or watches onto a public item
  (#1318, `link_would_publish`): every caller skips such a link and `link`
  refuses it.
- A want-list film (`owned_format` none) is never linked (#1277). The item's
  PATCH unlinks one that becomes a want row and links one that becomes owned
  (`link_owned_item`), never changing what is public. A link it skips is not
  retried on its own (see `link_owned_item`).
- The rating is one value: `set_rating` writes the title and the item.
- Linking a title to an item pushes the title's rating and its unlinked
  finished watches onto the item (`link`).
- For a linked movie, the item routes call the `item_*` functions here instead
  of `playthroughs` directly; they never call back into the routes.

The rules are pure (`finish_move`, `push_order`, `check_watch`,
`check_rating`); the async functions load rows, apply them and flush, and
never commit. Plan: docs/planning/2026-12-14-watch-log-tables-plan.md.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta
from typing import Literal, TypeVar

from sqlalchemy import and_, exists, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from models import (
    WATCH_STATES,
    WATCH_WHERE,
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    Playthrough,
    PlaythroughOutcome,
    StreamingPool,
    Watch,
    WatchTitle,
)
from shelf import playthroughs as playthroughs

FinishMove = Literal["apply_status", "add_past"]
Key = TypeVar("Key")

# The where a watch logged through the disc item's own controls takes.
DISC = "disc"


class WatchLogError(ValueError):
    """A watch, rating or link the rules refuse; a route answers it with a 422."""


# --- Pure rules. -----------------------------------------------------------


def finish_move(item_status: str) -> FinishMove:
    """How a finished watch reaches a linked item: a first finish moves the
    status, and a rewatch of a finished item adds a past run."""
    return "add_past" if item_status == ItemStatus.FINISHED.value else "apply_status"


def push_order(
    watches: Sequence[tuple[date, Key]], item_status: str
) -> list[tuple[Key, FinishMove]]:
    """The order and the move for pushing finished watches onto an item at
    link time: oldest first as past runs, and the latest as a finish
    (`finish_move`), so the item ends on the latest watch."""
    ordered = [key for _, key in sorted(watches, key=lambda pair: pair[0])]
    if not ordered:
        return []
    *earlier, latest = ordered
    moves: list[tuple[Key, FinishMove]] = [(key, "add_past") for key in earlier]
    moves.append((latest, finish_move(item_status)))
    return moves


def check_watch(
    *,
    media_type: str,
    watched_on: date,
    today: date,
    minutes_in: int | None = None,
    season: int | None = None,
    episode: int | None = None,
    where: str | None = None,
) -> None:
    """Refuses a watch that cannot be: a future day, a stop at no minutes, an
    episode on a film, a stop on a show, a season or episode below 1, an
    episode with no season, an unknown service."""
    if watched_on > today:
        raise WatchLogError(f"{watched_on.isoformat()} has not happened yet.")
    if minutes_in is not None and minutes_in <= 0:
        raise WatchLogError("A stop needs the minutes reached, above 0.")
    if media_type == "movie" and (season is not None or episode is not None):
        raise WatchLogError("A film has no season or episode.")
    if media_type == "tv" and minutes_in is not None:
        raise WatchLogError("A show is logged by episode, not by minutes.")
    if (season is not None and season < 1) or (episode is not None and episode < 1):
        raise WatchLogError("A season or episode number starts at 1.")
    if episode is not None and season is None:
        raise WatchLogError("An episode needs its season.")
    if where is not None and where not in WATCH_WHERE:
        raise WatchLogError(f"Unknown place to watch: {where}.")


def check_rating(rating: int | None) -> None:
    """A rating is 1 to 10, or None to clear it."""
    if rating is not None and not 1 <= rating <= 10:
        raise WatchLogError("A rating is from 1 to 10.")


def check_state(media_type: str, state: str | None) -> None:
    """A show's state is watching, finished or dropped (None clears it); a
    film has none."""
    if media_type != "tv":
        raise WatchLogError("Only a show has a state.")
    if state is not None and state not in WATCH_STATES:
        raise WatchLogError(f"Unknown state: {state}.")


def _highest(logged: Sequence[tuple[int, int]]) -> tuple[int, int] | None:
    """The highest `(season, episode)` outside season 0, not the latest row,
    so a rewatch of an earlier episode never moves progress back."""
    return max((p for p in logged if p[0] >= 1), default=None)


def next_episode(
    logged: Sequence[tuple[int, int]], season_counts: dict[int, int] | None = None
) -> tuple[int, int] | None:
    """The next episode to watch: one past the highest logged. With
    `season_counts` ({season: episode_count}) it rolls into the next season
    after a season's last episode, and is None once the last season is done."""
    top = _highest(logged)
    if top is None:
        return (1, 1)
    season, episode = top
    if season_counts is None or episode < season_counts.get(season, episode + 1):
        return (season, episode + 1)
    return (season + 1, 1) if season_counts.get(season + 1, 0) > 0 else None


def progress_count(
    logged: Sequence[tuple[int, int]], season_counts: dict[int, int]
) -> int:
    """How many episodes the highest logged one is into the show (season 0
    left out): the episodes of earlier seasons plus its own number."""
    top = _highest(logged)
    if top is None:
        return 0
    season, episode = top
    return sum(n for s, n in season_counts.items() if 0 < s < season) + episode


SNAPSHOT_MAX_AGE = timedelta(days=30)


def snapshot_refresh_due(
    progress: int,
    cached_episodes: int | None,
    fetched_at: datetime | None,
    now: datetime,
) -> bool:
    """A show's snapshot is refetched when progress reaches the cached episode
    count (new episodes may exist), when it is over 30 days old, or when it was
    never fetched or has no count."""
    if fetched_at is None or cached_episodes is None:
        return True
    return progress >= cached_episodes or now - fetched_at > SNAPSHOT_MAX_AGE


# --- Database side. --------------------------------------------------------


async def linked_item(session: AsyncSession, title: WatchTitle) -> Item | None:
    """The disc item a title is linked to, if any."""
    if title.item_id is None:
        return None
    return await session.get(Item, title.item_id)


_RUNTIME_KEYS = frozenset({"runtime_minutes", "episode_runtime_minutes"})


def stored_values(snapshot: Mapping | None) -> dict:
    """`snapshot` without its empty values (None, "", [] or a runtime of 0),
    which never overwrite a stored one. 0 is kept under every other key."""
    return {
        key: value
        for key, value in (snapshot or {}).items()
        if value not in (None, "", []) and not (key in _RUNTIME_KEYS and value == 0)
    }


def _write_snapshot(title: WatchTitle, disc: dict | None, pooled: dict | None) -> None:
    """Merges the disc's metadata, then the pool's snapshot, over the title's
    own, and writes only a changed value."""
    held = title.snapshot or {}
    merged = {**held, **stored_values(disc), **stored_values(pooled)}
    if merged != held:
        title.snapshot = merged


def _is_disc_of(
    title: WatchTitle, external_source: str | None, external_id: str | None
) -> bool:
    """Whether a linked item's metadata is this title's film: the item may have
    been re-matched since the link."""
    return external_source == "tmdb" and external_id == str(title.tmdb_id)


async def fill_snapshot(session: AsyncSession, title: WatchTitle) -> None:
    """Fills one title's snapshot from its disc and the streaming pool, under
    the title's row lock, on the committed snapshot. Does not commit."""
    title = await lock_title_row(session, title)
    item = await linked_item(session, title)
    disc = None
    if item is not None and _is_disc_of(title, item.external_source, item.external_id):
        disc = item.source_metadata
    pooled = await session.scalar(
        select(StreamingPool.snapshot).where(
            StreamingPool.media_type == title.media_type,
            StreamingPool.tmdb_id == title.tmdb_id,
        )
    )
    _write_snapshot(title, disc, pooled)
    await session.flush()


async def fill_snapshots(
    session: AsyncSession, title_ids: Sequence[uuid.UUID] | None = None
) -> None:
    """`fill_snapshot` for `title_ids`, or every title, in a constant number
    of queries. Does not commit.

    The titles are locked in `(media_type, tmdb_id)` order (the order
    `_lock_titles` takes them) and no item is locked, so it cannot cycle with
    a log, which holds its item and then the one title. It can still deadlock
    with a bulk item delete, which updates titles in item-id order; Postgres
    aborts one side and a retry works. Commit before taking any other lock.
    """
    query = (
        select(WatchTitle)
        .order_by(WatchTitle.media_type, WatchTitle.tmdb_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if title_ids is not None:
        query = query.where(WatchTitle.id.in_(title_ids))
    titles = list(await session.scalars(query))
    if not titles:
        return
    item_ids = [title.item_id for title in titles if title.item_id is not None]
    discs: dict[uuid.UUID | None, tuple[str | None, str | None, dict | None]] = {}
    if item_ids:
        rows = await session.execute(
            select(
                Item.id,
                Item.external_source,
                Item.external_id,
                Item.source_metadata,
            ).where(Item.id.in_(item_ids))
        )
        discs = {item_id: (source, ext, meta) for item_id, source, ext, meta in rows}
    pool_query = select(
        StreamingPool.media_type, StreamingPool.tmdb_id, StreamingPool.snapshot
    ).join(
        WatchTitle,
        and_(
            WatchTitle.media_type == StreamingPool.media_type,
            WatchTitle.tmdb_id == StreamingPool.tmdb_id,
        ),
    )
    if title_ids is not None:
        pool_query = pool_query.where(WatchTitle.id.in_(title_ids))
    pooled = {
        (media_type, tmdb_id): snapshot
        for media_type, tmdb_id, snapshot in await session.execute(pool_query)
    }
    for title in titles:
        source, external_id, meta = discs.get(title.item_id, (None, None, None))
        disc = meta if _is_disc_of(title, source, external_id) else None
        _write_snapshot(title, disc, pooled.get((title.media_type, title.tmdb_id)))
    await session.flush()


async def title_for_item(session: AsyncSession, item: Item) -> WatchTitle | None:
    """The film title linked to `item`, or None (no title, or not a film).
    The item routes call `watch_log` only when this answers a title."""
    if item.type != ItemType.MOVIE:
        return None
    return await session.scalar(select(WatchTitle).where(WatchTitle.item_id == item.id))


async def lock_title_row(session: AsyncSession, title: WatchTitle) -> WatchTitle:
    """Takes the title row's lock (`SELECT ... FOR UPDATE`) and re-reads it, so
    what a writer that held the lock first committed is seen. Pending changes
    are flushed first (autoflush), so none is lost to the refresh."""
    await session.flush()
    locked = await session.scalar(
        select(WatchTitle)
        .where(WatchTitle.id == title.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if locked is None:
        raise WatchLogError("That title is gone.")
    return locked


async def lock_title(
    session: AsyncSession,
    media_type: str,
    tmdb_id: int,
    *,
    title: str,
    year: int | None = None,
    poster_url: str | None = None,
) -> WatchTitle:
    """The title for `(media_type, tmdb_id)`, locked `FOR UPDATE`; made from
    `title`, `year` and `poster_url` when there is none. Does not commit.

    Two sessions logging one title serialise on the row, and the second sees
    the first's rows. A missing title is created in a savepoint; the loser of
    a race on the unique key rolls the savepoint back, then re-selects and
    locks the winner's row. An existing title keeps its fields.
    """
    query = (
        select(WatchTitle)
        .where(WatchTitle.media_type == media_type, WatchTitle.tmdb_id == tmdb_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    found = await session.scalar(query)
    if found is not None:
        return found
    try:
        async with session.begin_nested():
            session.add(
                WatchTitle(
                    media_type=media_type,
                    tmdb_id=tmdb_id,
                    title=title,
                    year=year,
                    poster_url=poster_url,
                )
            )
    except IntegrityError:
        found = await session.scalar(query)
        if found is None:
            raise
        return found
    created = await session.scalar(query)
    assert created is not None
    return created


async def _open_watch(session: AsyncSession, title: WatchTitle) -> Watch | None:
    return await session.scalar(
        select(Watch).where(Watch.title_id == title.id, Watch.minutes_in.is_not(None))
    )


async def _finished_run_ids(session: AsyncSession, item: Item) -> set[uuid.UUID]:
    rows = await playthroughs.load_rows(session, item.id)
    return {row.id for row in rows if row.outcome == PlaythroughOutcome.FINISHED}


async def _new_finished_run(
    session: AsyncSession, item: Item, before: set[uuid.UUID]
) -> Playthrough | None:
    """The finished run a write just added or closed: the one finished run
    that was not finished before it."""
    rows = await playthroughs.load_rows(session, item.id)
    return next(
        (
            row
            for row in rows
            if row.outcome == PlaythroughOutcome.FINISHED and row.id not in before
        ),
        None,
    )


async def _finish_item(
    session: AsyncSession, item: Item, watched_on: date, today: date, move: FinishMove
) -> Playthrough | None:
    """Writes one finished watch onto the item's runs; answers the run."""
    before = await _finished_run_ids(session, item)
    if move == "add_past":
        await playthroughs.add_past(session, item, None, watched_on)
    else:
        await playthroughs.apply_status(
            session,
            item,
            ItemStatus.FINISHED,
            today,
            on=watched_on,
            undo_misclick=False,
        )
    return await _new_finished_run(session, item, before)


async def log_watch(
    session: AsyncSession,
    title: WatchTitle,
    watched_on: date,
    *,
    minutes_in: int | None = None,
    where: str | None = None,
    note: str | None = None,
    season: int | None = None,
    episode: int | None = None,
    today: date | None = None,
) -> Watch:
    """Logs one sitting. Does not commit.

    A film's stop writes or moves on its one stopped row. A film's finish
    closes that row, or adds one, and for a linked item writes the run
    (`finish_move`) and keeps its id on the watch. A show's episode is a row.
    Raises WatchLogError (or playthroughs.PlaythroughError for a day the
    item's open run cannot end on).
    """
    today = today or playthroughs.server_today()
    check_watch(
        media_type=title.media_type,
        watched_on=watched_on,
        today=today,
        minutes_in=minutes_in,
        season=season,
        episode=episode,
        where=where,
    )
    row = await _open_watch(session, title) if title.media_type == "movie" else None
    if row is not None and minutes_in is None and row.watched_on > watched_on:
        row = None  # A finish dated before the stop is another sitting.
    if row is None:
        row = Watch(title_id=title.id)
        session.add(row)
    row.watched_on = watched_on
    row.minutes_in = minutes_in
    row.season = season
    row.episode = episode
    if where is not None:
        row.where_watched = where
    if note is not None:
        row.note = note
    await session.flush()
    await fill_snapshot(session, title)
    if title.media_type != "movie" or minutes_in is not None:
        return row
    item = await linked_item(session, title)
    if item is not None:
        move = finish_move(ItemStatus(item.status).value)
        run = await _finish_item(session, item, watched_on, today, move)
        row.playthrough_id = run.id if run else None
        await session.flush()
    return row


async def set_state(
    session: AsyncSession, title: WatchTitle, state: str | None
) -> None:
    """A show's state: watching, finished or dropped. Does not commit."""
    check_state(title.media_type, state)
    title.state = state
    await session.flush()


async def set_rating(
    session: AsyncSession, title: WatchTitle, rating: int | None
) -> None:
    """The one rating: writes the title's and its linked item's together.
    Does not commit."""
    check_rating(rating)
    title.rating = rating
    item = await linked_item(session, title)
    if item is not None:
        item.rating = rating
    await fill_snapshot(session, title)


async def _meet_existing_runs(
    session: AsyncSession, title: WatchTitle, item: Item, pending: list[Watch]
) -> list[Watch]:
    """Before a link pushes watches onto the item: pairs each pending watch
    with an unlinked finished run of its own day (one to one), and gives every
    other unlinked dated finished run a `disc` watch. Answers the pending
    watches that found no run, in their order."""
    rows = await playthroughs.load_rows(session, item.id)
    finished = [r for r in rows if r.outcome == PlaythroughOutcome.FINISHED]
    if not finished:
        return pending
    taken = set(
        await session.scalars(
            select(Watch.playthrough_id).where(
                Watch.playthrough_id.in_([r.id for r in finished])
            )
        )
    )
    free = [r for r in finished if r.id not in taken and r.finished_on is not None]
    unmatched: list[Watch] = []
    for watch in pending:
        run = next((r for r in free if r.finished_on == watch.watched_on), None)
        if run is None:
            unmatched.append(watch)
        else:
            watch.playthrough_id = run.id
            free.remove(run)
    for run in free:
        session.add(
            Watch(
                title_id=title.id,
                watched_on=run.finished_on,
                where_watched=DISC,
                playthrough_id=run.id,
                note=run.note,
            )
        )
    await session.flush()
    return unmatched


async def mark_seen_before(
    session: AsyncSession, title: WatchTitle, rating: int | None
) -> None:
    """A film seen before the log began, rated with no dated watch: rates the
    title (`set_rating`) and marks it `seen_before`. A rating is required.
    Writes no watch. Does not commit."""
    if rating is None:
        raise WatchLogError("A film seen before needs a rating.")
    await set_rating(session, title, rating)
    title.seen_before = True
    await session.flush()


async def delete_watch(session: AsyncSession, watch: Watch) -> None:
    """Deletes a watch that has no disc run. A run's watch goes with the run
    (`item_delete_run`), so one that still has a run is refused. Does not
    commit."""
    if watch.playthrough_id is not None:
        raise WatchLogError(
            "This watch is a run on the disc; delete the run on the item."
        )
    await session.delete(watch)
    await session.flush()


async def link_would_publish(
    session: AsyncSession, title: WatchTitle, item: Item
) -> bool:
    """Whether linking would copy private data onto a public item: the item is
    public, and the title is private and holds a rating or any watch, finished
    or stopped. A fresh or empty private title publishes nothing. The caller holds
    both row locks; `link` checks again under its own."""
    if not item.is_public or title.is_public:
        return False
    if title.rating is not None:
        return True
    return bool(
        await session.scalar(select(exists().where(Watch.title_id == title.id)))
    )


async def link(
    session: AsyncSession,
    title: WatchTitle,
    item: Item,
    *,
    today: date | None = None,
    fill: bool = True,
) -> None:
    """Links a film title to its disc item. Does not commit.

    Refuses a show, an item that is not a film, a want-list row
    (`owned_format` none), a title already linked, an item another title holds
    and a public item for a private title with data (`link_would_publish`).
    The title's rating, if any, is written onto the
    item (a title with none takes the item's), and its finished watches with
    no run become the item's runs in date order (`push_order`), each keeping
    its run's id. `fill=False` leaves the snapshot to the caller
    (`link_new_items`, which fills its batch at once).
    """
    today = today or playthroughs.server_today()
    # Item lock first, then the title's (item -> title, as everywhere), and
    # reload the item so is_public below is committed state (#1153). The
    # refresh updates this same object in place.
    refreshed = await session.get(
        Item, item.id, with_for_update=True, populate_existing=True
    )
    if refreshed is not None:
        item = refreshed
    if title.media_type != "movie" or item.type != ItemType.MOVIE:
        raise WatchLogError("Only a film links to a film on the shelf.")
    if item.owned_format == OwnedFormat.NONE:
        raise WatchLogError("A want-list film is not a disc, so it cannot be linked.")
    title = await lock_title_row(session, title)
    if title.item_id is not None:
        raise WatchLogError("This title is already linked to a disc.")
    if await title_for_item(session, item) is not None:
        raise WatchLogError("That disc is already linked to another title.")
    if await link_would_publish(session, title, item):
        raise WatchLogError(
            "Linking would publish this title's private rating or watches."
        )
    # Never widens: a private item makes the title private; a public item
    # leaves the title's own choice alone (#1153).
    title.is_public = title.is_public and item.is_public
    if title.rating is not None:
        item.rating = title.rating
    elif item.rating is not None:
        title.rating = item.rating
    result = await session.execute(
        select(Watch)
        .where(
            Watch.title_id == title.id,
            Watch.minutes_in.is_(None),
            Watch.playthrough_id.is_(None),
        )
        .order_by(Watch.watched_on, Watch.created_at)
    )
    pending = list(result.scalars())
    pending = await _meet_existing_runs(session, title, item, pending)
    by_id = {watch.id: watch for watch in pending}
    # An open run that started after the latest watch cannot finish on it:
    # then that watch, too, is a past run.
    status = ItemStatus(item.status).value
    open_run = next(
        (
            row
            for row in await playthroughs.load_rows(session, item.id)
            if row.outcome is None
        ),
        None,
    )
    if (
        pending
        and open_run is not None
        and open_run.started_on is not None
        and open_run.started_on > pending[-1].watched_on
    ):
        status = ItemStatus.FINISHED.value
    plan = push_order([(watch.watched_on, watch.id) for watch in pending], status)
    for watch_id, move in plan:
        watch = by_id[watch_id]
        run = await _finish_item(session, item, watch.watched_on, today, move)
        watch.playthrough_id = run.id if run else None
    title.item_id = item.id
    await session.flush()
    if fill:
        await fill_snapshot(session, title)


def tmdb_movie_id(item: Item) -> int | None:
    """The TMDB film id a freshly created disc links by, or None when the item
    is not a TMDB film with a numeric id, or is a want-list row
    (`owned_format` none) rather than a disc; neither is ever linked. An unset
    `owned_format` counts as owned."""
    external_id = item.external_id
    if (
        item.type != ItemType.MOVIE
        or item.owned_format == OwnedFormat.NONE
        or item.external_source != "tmdb"
        or external_id is None
        or not (external_id.isascii() and external_id.isdigit())
    ):
        return None
    return int(external_id)


async def link_owned_item(session: AsyncSession, item: Item) -> WatchTitle | None:
    """Links a want-list film that has just become owned to its title, made
    (private) when there is none. The caller holds the item's lock and has
    flushed its changes. Does not commit.

    Answers the title it linked, or None: not a TMDB film, already linked, the
    title holds another disc, the title is public and the item is not (linking
    would hide it), or linking would copy private data onto a public item
    (`link_would_publish`). A fresh or empty private title links.

    Nothing retries a skipped link on its own, publishing the item included.
    The owner retries by setting the item to the want list and back to owned
    once the two visibilities match; rating the title through
    `POST /api/watching/rate` also links an unlinked disc, unless
    `link_would_publish`.
    """
    tmdb_id = tmdb_movie_id(item)
    if tmdb_id is None or await title_for_item(session, item) is not None:
        return None
    # Item lock first, then the title's; both are re-read before deciding.
    refreshed = await session.get(
        Item, item.id, with_for_update=True, populate_existing=True
    )
    if refreshed is None:
        return None
    title = await lock_title(
        session,
        "movie",
        tmdb_id,
        title=refreshed.title,
        year=refreshed.year,
        poster_url=refreshed.cover_url,
    )
    if title.item_id is not None:
        return None
    if (title.is_public and not refreshed.is_public) or await link_would_publish(
        session, title, refreshed
    ):
        return None
    await link(session, title, refreshed)
    return title


class LinkRefused(Exception):
    """`link_new_items` refused one item; `item_id` names it and `error` is
    the rule's own words (a WatchLogError or PlaythroughError)."""

    def __init__(self, item_id: uuid.UUID, error: Exception):
        super().__init__(str(error))
        self.item_id = item_id
        self.error = error


# Ids per locking SELECT and rows per title INSERT (a title row binds seven
# parameters, a select one per id; both stay far under Postgres' 65,535).
_TITLE_CHUNK = 500


async def _lock_titles(
    session: AsyncSession, tmdb_ids: Sequence[int]
) -> dict[int, WatchTitle]:
    """The movie titles for `tmdb_ids`, locked `FOR UPDATE` in `tmdb_id`
    order, one statement per chunk of ascending ids (so the order holds across
    chunks). Re-reads each row, so a racing writer's commit is seen."""
    found: dict[int, WatchTitle] = {}
    ordered = sorted(tmdb_ids)
    for start in range(0, len(ordered), _TITLE_CHUNK):
        rows = await session.scalars(
            select(WatchTitle)
            .where(
                WatchTitle.media_type == "movie",
                WatchTitle.tmdb_id.in_(ordered[start : start + _TITLE_CHUNK]),
            )
            .order_by(WatchTitle.tmdb_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        found.update({title.tmdb_id: title for title in rows})
    return found


def _has_finished_run(item: Item, today: date) -> bool:
    """Whether the new item has a finished run. `times_completed` (already
    synced by `seed_rows`) is the real signal; the status check and the
    `playthroughs.seed` replay are a conservative backstop, so a doubt falls
    to the full `link`."""
    if item.status == ItemStatus.FINISHED or item.times_completed > 0:
        return True
    runs = playthroughs.seed(
        ItemStatus(item.status).value,
        item.started_at,
        item.finished_at,
        item.times_completed,
        today,
    )
    return any(run.outcome == "finished" for run in runs)


async def link_new_items(
    session: AsyncSession, items: Sequence[Item], *, today: date
) -> None:
    """Links a batch of freshly created, seeded discs to their log titles
    (found or made from each item's own title, year and cover), in a constant
    number of statements for the common case. Makes no TMDB call. Does not
    commit.

    Every title linked here has its snapshot filled in one batch at the end,
    from the pool and any metadata its item already holds. Intake enriches an
    item only after this commit, so a new disc usually has none yet: the
    weekly queue job, a log or a rating fills it then.

    Titles for every eligible TMDB id are bulk-inserted in ascending `tmdb_id`
    order (`ON CONFLICT DO NOTHING RETURNING tmdb_id`, which records the ones
    this call created); then every title is locked in one ordered pass
    (`_lock_titles`). Then each item, in input order: a title that already
    holds a disc is left alone; a title this call created, for an item with no
    finished run, is linked in memory (a title with no watches and no rating
    needs only `is_public`, the rating carried and `item_id`); every other
    case, including a title that existed already or a racing writer made,
    calls `link`, apart from the skip below. A refusal raises `LinkRefused`
    naming the item.

    Visibility: a new private disc linking to a public title that existed
    before this call (and holds no disc) inherits the title's visibility: the
    item is made public and flushed before `link`, which reloads the item, so
    the title stays public (#1236; it was made private per #1153). This rule
    leaves private titles, titles this call created and manual `link` alone.

    A public disc is not linked to a private title that holds a rating or a
    watch (`link_would_publish`, #1318): the item is still created, the title is
    untouched and the rest of the batch links as usual.

    Lock order: inserts go in `tmdb_id` order, then every title is locked in
    one ordered pass, so two concurrent batches take title locks in the same
    order. The new items are uncommitted and invisible to other transactions,
    so nobody can hold an item's lock and wait on a title: no cycle with the
    usual item -> title order. `link` then locks the (uncontended) new item.
    """
    eligible: list[tuple[int, Item]] = []
    for item in items:
        tmdb_id = tmdb_movie_id(item)
        if tmdb_id is not None:
            eligible.append((tmdb_id, item))
    if not eligible:
        return
    first_item: dict[int, Item] = {}
    for tmdb_id, item in eligible:
        first_item.setdefault(tmdb_id, item)

    ordered = sorted(first_item)
    created_ids: set[int] = set()
    for start in range(0, len(ordered), _TITLE_CHUNK):
        chunk = ordered[start : start + _TITLE_CHUNK]
        inserted = await session.execute(
            pg_insert(WatchTitle)
            .values(
                [
                    {
                        "id": uuid.uuid4(),
                        "media_type": "movie",
                        "tmdb_id": tmdb_id,
                        "title": first_item[tmdb_id].title,
                        "year": first_item[tmdb_id].year,
                        "poster_url": first_item[tmdb_id].cover_url,
                        "snapshot": stored_values(first_item[tmdb_id].source_metadata),
                        "seen_before": False,
                        "is_public": False,
                    }
                    for tmdb_id in chunk
                ]
            )
            .on_conflict_do_nothing(index_elements=["media_type", "tmdb_id"])
            .returning(WatchTitle.tmdb_id)
        )
        created_ids.update(inserted.scalars())
    titles = await _lock_titles(session, ordered)
    to_fill: list[uuid.UUID] = []

    for tmdb_id, item in eligible:
        title = titles.get(tmdb_id)
        if title is None:
            raise LinkRefused(item.id, WatchLogError("That title is gone."))
        if title.item_id is not None:
            continue
        if tmdb_id not in created_ids and title.is_public and not item.is_public:
            # The disc inherits the public title's visibility (#1236). Flushed
            # because `link` reloads the item's committed state.
            item.is_public = True
            await session.flush()
        # A title this call created is empty, so it can publish nothing.
        if tmdb_id not in created_ids and await link_would_publish(
            session, title, item
        ):
            continue
        try:
            if tmdb_id in created_ids and not _has_finished_run(item, today):
                title.is_public = title.is_public and item.is_public
                if title.rating is None:
                    title.rating = item.rating
                title.item_id = item.id
            else:
                await link(session, title, item, today=today, fill=False)
            to_fill.append(title.id)
        except (playthroughs.PlaythroughError, WatchLogError) as error:
            raise LinkRefused(item.id, error) from error
    await session.flush()
    if to_fill:
        await fill_snapshots(session, to_fill)


async def _log_run(
    session: AsyncSession,
    title: WatchTitle,
    run: Playthrough | None,
    *,
    close_stop: bool = True,
) -> None:
    """A finished run made from the item's own controls becomes a watch: it
    closes the stopped row if there is one (`close_stop`, the status control
    finishing the viewing in progress), else adds a disc watch."""
    if run is None or run.finished_on is None:
        return
    row = await _open_watch(session, title) if close_stop else None
    if row is not None and row.watched_on > run.finished_on:
        row = None  # A finish dated before the stop is another sitting.
    if row is None:
        row = Watch(title_id=title.id, where_watched=DISC)
        session.add(row)
    row.watched_on = run.finished_on
    row.minutes_in = None
    row.playthrough_id = run.id
    if run.note is not None:
        row.note = run.note
    await session.flush()


async def item_status(
    session: AsyncSession,
    item: Item,
    title: WatchTitle,
    target: ItemStatus,
    today: date,
    *,
    on: date | None = None,
    note: str | None = None,
) -> None:
    """The status control on a linked film: `apply_status` as for any item,
    then a run it finished is logged (`_log_run`). Does not commit."""
    before = await _finished_run_ids(session, item)
    await playthroughs.apply_status(session, item, target, today, on=on, note=note)
    await _log_run(session, title, await _new_finished_run(session, item, before))


async def item_add_past(
    session: AsyncSession,
    item: Item,
    title: WatchTitle,
    started_on: date | None,
    finished_on: date | None,
) -> None:
    """A past run added on a linked film: a dated one is logged as a new
    watch (a stopped one stays open: an old run does not finish it); an
    undated one has no day to log until a finish date is given. Does not
    commit."""
    before = await _finished_run_ids(session, item)
    await playthroughs.add_past(session, item, started_on, finished_on)
    run = await _new_finished_run(session, item, before)
    await _log_run(session, title, run, close_stop=False)


async def item_edit_dates(
    session: AsyncSession,
    item: Item,
    title: WatchTitle,
    number: int,
    changes: dict[str, date | None],
) -> None:
    """A run's dates corrected on a linked film: its watch moves to the new
    finish, or goes when the finish is cleared; a run first given a finish
    becomes a watch. Does not commit."""
    await playthroughs.edit_dates(session, item, number, changes)
    rows = await playthroughs.load_rows(session, item.id)
    # edit_dates has already raised LookupError for an unknown number.
    run = next(row for row in rows if row.number == number)
    watch = await session.scalar(select(Watch).where(Watch.playthrough_id == run.id))
    if watch is None:
        if run.outcome == PlaythroughOutcome.FINISHED:
            await _log_run(session, title, run, close_stop=False)
        return
    if run.finished_on is None:
        await session.delete(watch)
    else:
        watch.watched_on = run.finished_on
    await session.flush()


async def unlink_item(
    session: AsyncSession, item: Item, *, private: bool | None = None
) -> None:
    """Clears the title linked to `item`, whatever the item's type now: an
    item retyped away from film leaves the log (its watches stay, unlinked).
    `private` says the item is (or is about to be) private; it defaults to
    `not item.is_public`, so a caller that has pending changes to
    `is_public` passes the outcome (#1153). Does not commit."""
    if private is None:
        private = not item.is_public
    title = await session.scalar(
        select(WatchTitle).where(WatchTitle.item_id == item.id)
    )
    if title is not None:
        title.item_id = None
        if private:
            # The film was private: its watches must not turn public with the
            # link gone (#1153).
            title.is_public = False
        # The runs belong to the item; a later link must see these watches as
        # unlinked (`link` takes only those with no run).
        await session.execute(
            update(Watch).where(Watch.title_id == title.id).values(playthrough_id=None)
        )
        await session.flush()


async def item_delete_run(session: AsyncSession, item: Item, number: int) -> None:
    """A run deleted on a linked film: `delete_run`, and its watch with it.
    Does not commit. (The key itself only clears, so deleting the disc keeps
    the log's history.)"""
    rows = await playthroughs.load_rows(session, item.id)
    run = next((row for row in rows if row.number == number), None)
    # Found before the run goes: deleting it clears the watch's key.
    watch = (
        await session.scalar(select(Watch).where(Watch.playthrough_id == run.id))
        if run is not None
        else None
    )
    await playthroughs.delete_run(session, item, number)
    if watch is not None:
        await session.delete(watch)
        await session.flush()
