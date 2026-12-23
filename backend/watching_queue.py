"""The weekly Watching queue build (#1069, epic #933): what to watch this week.

Three 60-minute slots. Carry-overs come first: a film stopped part-way takes
`ceil(remaining / 60)` slots, and each show being watched takes one slot of its
next episodes (consecutive ones while they fit 60 minutes, at least one). New
picks then come from the streaming pool, best score first, skipping any that no
longer fit, until the slots are full.

The packer and scoring are pure (`classify`, `candidate_entries`, `pack`) and
tested without a database. `build` reads the log and the pool, `replace_queue`
swaps the rows in one transaction, so a build that fails anywhere leaves last
week's queue untouched. No network and no model call. Plan:
docs/planning/2026-12-17-watching-queue-build-design.md.

The queue is admin only. Its `services` come from the pool and are never
public.
"""

from __future__ import annotations

import math
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from models import StreamingPool, Watch, WatchQueueSlot, WatchTitle
from shelf.facets import snapshot_tags
from shelf.picker import PickerItem, Taste, build_taste, score_pool
from shelf.picker_routes import load_log_items
from strategies import STRATEGIES, Strategy
from watch_log import next_episode, stored_values

SLOT_MINUTES = 60
CAPACITY = 3
# Used when a title's detail (and so its runtime) is not fetched yet.
DEFAULT_FILM_MINUTES = 120
DEFAULT_EPISODE_MINUTES = 45
# Workout-fit: a long film or episode and a subtitled title are marked down,
# never left out.
LONG_FILM_MINUTES = 150
LONG_EPISODE_MINUTES = 75
LONG_FACTOR = 0.85
SUBTITLED_FACTOR = 0.9
# A carry-over is always ahead of a new pick; the number only fills the column.
CARRY_SCORE = 100.0
SCORE_TERMS = ("affinity", "quality")

Key = tuple[str, int]


def _tv_size(item: PickerItem) -> tuple[str, float] | None:
    minutes = item.runtime_minutes
    return None if minutes is None else ("minutes", float(minutes))


# A show's strategy lives here, outside `STRATEGIES`, so a show is never a pick
# for Play Next (the taste story left TV out of the registry on purpose). The
# two scoring terms read nothing from it; it is there for `score_pool`.
TV = Strategy(
    type="tv",
    verb="Watch",
    pool=lambda item, mode: False,
    size=_tv_size,
    bands={},
    slots=lambda mode: (),
)
QUEUE_STRATEGIES: dict[str, Strategy] = {"movie": STRATEGIES["movie"], "tv": TV}


@dataclass(frozen=True)
class Entry:
    """One queue entry before it is stored."""

    kind: str
    media_type: str
    tmdb_id: int
    title_id: uuid.UUID | None
    slots_used: int
    minutes: int
    score: float
    reason: str
    services: tuple[str, ...]
    snapshot: dict
    season: int | None = None
    episode: int | None = None
    episodes: int | None = None


@dataclass(frozen=True)
class LogWatch:
    watched_on: date
    minutes_in: int | None
    season: int | None
    episode: int | None


@dataclass(frozen=True)
class LogTitle:
    """A watch-log title with its watches, as the classifier reads it."""

    id: uuid.UUID
    media_type: str
    tmdb_id: int
    title: str
    year: int | None
    poster_url: str | None
    snapshot: dict
    state: str | None
    seen_before: bool
    item_id: uuid.UUID | None
    watches: tuple[LogWatch, ...] = ()


@dataclass(frozen=True)
class PoolTitle:
    media_type: str
    tmdb_id: int
    snapshot: dict
    services: tuple[str, ...]


@dataclass(frozen=True)
class Plan:
    entries: list[Entry]
    carried: int
    new: int


def _number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value)


def _runtime(media_type: str, snapshot: Mapping) -> int:
    key = "episode_runtime_minutes" if media_type == "tv" else "runtime_minutes"
    minutes = _number(snapshot.get(key))
    if minutes and minutes > 0:
        return round(minutes)
    return DEFAULT_EPISODE_MINUTES if media_type == "tv" else DEFAULT_FILM_MINUTES


def season_counts(snapshot: Mapping) -> dict[int, int]:
    """{season: episode count} from the snapshot's `seasons`, specials left out."""
    seasons = snapshot.get("seasons")
    counts: dict[int, int] = {}
    for entry in seasons if isinstance(seasons, list) else []:
        if not isinstance(entry, dict):
            continue
        number, count = entry.get("season_number"), entry.get("episode_count")
        if isinstance(number, int) and isinstance(count, int) and number > 0:
            counts[number] = count
    return counts


def film_slots(runtime: float, minutes_in: float = 0) -> int:
    """Slots a film (or what is left of it) takes: one per started 60 minutes,
    at least one, at most `CAPACITY`."""
    left = max(runtime - minutes_in, 0)
    return min(CAPACITY, max(1, math.ceil(left / SLOT_MINUTES)))


def plan_episodes(
    start: tuple[int, int] | None, counts: dict[int, int], runtime: int
) -> list[tuple[int, int]]:
    """Consecutive episodes from `start` while the total stays within one slot,
    at least one. Empty when there is no next episode (`start` is None)."""
    taken: list[tuple[int, int]] = []
    current = start
    while current is not None:
        if taken and (len(taken) + 1) * runtime > SLOT_MINUTES:
            break
        taken.append(current)
        current = next_episode([current], counts or None)
    return taken


def _episode_label(episodes: list[tuple[int, int]]) -> str:
    def one(pair: tuple[int, int]) -> str:
        return f"S{pair[0]}E{pair[1]}"

    if len(episodes) == 1:
        return one(episodes[0])
    return f"{one(episodes[0])} to {one(episodes[-1])}"


def _stored_snapshot(title: str, year: int | None, poster: str | None) -> dict:
    return {"title": title, "year": year, "poster_url": poster}


def classify(
    titles: Sequence[LogTitle],
    services: Mapping[Key, tuple[str, ...]],
    pool_snapshots: Mapping[Key, Mapping] | None = None,
) -> tuple[list[Entry], set[Key]]:
    """The carry-overs in order (stopped films, then shows being watched, each
    latest watch first) and the keys no new pick may take: every title the log
    has finished, marked seen before, dropped or linked to a disc, plus the
    carry-overs themselves. A show with no next episode is skipped. Runtime and
    season counts come from the pool's snapshot over the title's, as
    `watch_log` merges them (an empty pool value hides nothing)."""
    carries: list[tuple[int, float, str, Entry]] = []
    excluded: set[Key] = set()
    for title in titles:
        key = (title.media_type, title.tmdb_id)
        logged = [w for w in title.watches if w.season and w.episode]
        entry: Entry | None = None
        pooled = stored_values((pool_snapshots or {}).get(key))
        snapshot = {**title.snapshot, **pooled}
        if title.media_type == "movie":
            stopped = [w for w in title.watches if w.minutes_in is not None]
            runtime = _runtime("movie", snapshot)
            if stopped:
                watch = max(stopped, key=lambda w: w.watched_on)
                minutes_in = watch.minutes_in or 0
                slots = film_slots(runtime, minutes_in)
                entry = Entry(
                    kind="carry",
                    media_type="movie",
                    tmdb_id=title.tmdb_id,
                    title_id=title.id,
                    slots_used=slots,
                    minutes=max(runtime - minutes_in, 1),
                    score=CARRY_SCORE,
                    reason=f"Stopped {minutes_in} minutes in; {runtime} minutes in all",
                    services=services.get(key, ()),
                    snapshot=_stored_snapshot(
                        title.title, title.year, title.poster_url
                    ),
                )
        elif title.state == "watching":
            counts = season_counts(snapshot)
            runtime = _runtime("tv", snapshot)
            upcoming = plan_episodes(
                next_episode(
                    [(w.season or 0, w.episode or 0) for w in logged], counts or None
                ),
                counts,
                runtime,
            )
            if upcoming:
                entry = Entry(
                    kind="carry",
                    media_type="tv",
                    tmdb_id=title.tmdb_id,
                    title_id=title.id,
                    slots_used=1,
                    minutes=runtime * len(upcoming),
                    score=CARRY_SCORE,
                    reason=f"Next up: {_episode_label(upcoming)}",
                    services=services.get(key, ()),
                    snapshot=_stored_snapshot(
                        title.title, title.year, title.poster_url
                    ),
                    season=upcoming[0][0],
                    episode=upcoming[0][1],
                    episodes=len(upcoming),
                )
        if entry is not None:
            latest = max((w.watched_on for w in title.watches), default=date.min)
            carries.append(
                (
                    0 if title.media_type == "movie" else 1,
                    -latest.toordinal(),
                    title.title,
                    entry,
                )
            )
            excluded.add(key)
        elif (
            title.state in ("watching", "finished", "dropped")
            or title.item_id
            or title.seen_before
            or any(w.minutes_in is None for w in title.watches)
        ):
            excluded.add(key)
    carries.sort(key=lambda row: row[:3])
    return [row[3] for row in carries], excluded


def _community(snapshot: Mapping) -> float | None:
    """The 0-100 community score: the detail's, else discover's vote average
    (0-10); a title nobody voted on has none (TMDB reads 0.0 for it)."""
    score = _number(snapshot.get("community_score"))
    votes = _number(snapshot.get("community_votes"))
    if score is None:
        score = _number(snapshot.get("vote_average"))
        votes = _number(snapshot.get("vote_count"))
    return score * 10 if score is not None and votes else None


def to_pool_picker_item(pool: PoolTitle) -> PickerItem:
    """A pool title as picker's plain data: never owned, never a reference."""
    snapshot = pool.snapshot
    genres = snapshot.get("genres")
    keywords = snapshot.get("keywords")
    return PickerItem(
        id=f"{pool.media_type}:{pool.tmdb_id}",
        title=str(snapshot.get("title") or ""),
        type=pool.media_type,
        status="backlog",
        owned=False,
        rating=None,
        favorite=False,
        pinned=False,
        external_id=None,
        year=snapshot.get("year") if isinstance(snapshot.get("year"), int) else None,
        cover_url=snapshot.get("poster_url"),
        platform_id=None,
        platform=None,
        creator=None,
        genres=tuple(str(g) for g in genres if g) if isinstance(genres, list) else (),
        themes=(),
        keywords=tuple(str(k) for k in keywords if k)
        if isinstance(keywords, list)
        else (),
        game_modes=(),
        player_perspectives=(),
        similar_games=(),
        community_score=_community(snapshot),
        time_to_beat_hours=None,
        release_date=None,
        acquired_at=None,
        started_at=None,
        source="tmdb",
        tags=snapshot_tags(snapshot),
        runtime_minutes=_number(
            snapshot.get(
                "episode_runtime_minutes"
                if pool.media_type == "tv"
                else "runtime_minutes"
            )
        ),
    )


def workout_fit(media_type: str, runtime: int, language: object) -> float:
    """1.0, or less for a long film or episode and for a subtitled title."""
    factor = 1.0
    limit = LONG_EPISODE_MINUTES if media_type == "tv" else LONG_FILM_MINUTES
    if runtime > limit:
        factor *= LONG_FACTOR
    if isinstance(language, str) and language and language != "en":
        factor *= SUBTITLED_FACTOR
    return factor


def score_titles(
    pool: Sequence[PoolTitle], taste: Taste, today: date
) -> dict[Key, float]:
    """Each pool title's score, 0-100: community score alone while the taste
    profile is empty, else the affinity/quality mean (`PICKER_WEIGHTS`), then
    the workout-fit factor."""
    empty = not taste.profile.weights
    terms = ("quality",) if empty else SCORE_TERMS
    scores: dict[Key, float] = {}
    for media_type, strategy in QUEUE_STRATEGIES.items():
        items = [to_pool_picker_item(p) for p in pool if p.media_type == media_type]
        by_id = {f"{p.media_type}:{p.tmdb_id}": p for p in pool}
        for scored in score_pool(items, taste, strategy, "medium", today, terms=terms):
            title = by_id[scored.item.id]
            runtime = _runtime(media_type, title.snapshot)
            factor = workout_fit(
                media_type, runtime, title.snapshot.get("original_language")
            )
            scores[(media_type, title.tmdb_id)] = scored.total * factor
    return scores


def _service_label(services: Sequence[str]) -> str:
    return ", ".join(s.replace("_", " ") for s in services)


def reason_for(
    services: Sequence[str], media_type: str, minutes: int, *, checked: bool = False
) -> str:
    """A new pick's reason: where it is, then its length (a film) or its start
    (a show). `checked` is a re-check's answer: no service now reads "Not on
    your services now" instead of the build's "In the pool"."""
    if services:
        where = f"On {_service_label(services)}"
    else:
        where = "Not on your services now" if checked else "In the pool"
    tail = f"{minutes} minutes" if media_type == "movie" else "starts at S1E1"
    return f"{where}; {tail}"


def candidate_entries(
    pool: Sequence[PoolTitle],
    taste: Taste,
    today: date,
    excluded: set[Key],
) -> list[Entry]:
    """New-pick entries for every pool title not excluded, best score first
    (ties on title, then id)."""
    open_pool = [p for p in pool if (p.media_type, p.tmdb_id) not in excluded]
    scores = score_titles(open_pool, taste, today)
    entries: list[Entry] = []
    for title in open_pool:
        snapshot = title.snapshot
        runtime = _runtime(title.media_type, snapshot)
        score = round(scores[(title.media_type, title.tmdb_id)], 2)
        common = {
            "kind": "new",
            "media_type": title.media_type,
            "tmdb_id": title.tmdb_id,
            "title_id": None,
            "score": score,
            "services": title.services,
            "snapshot": _stored_snapshot(
                str(snapshot.get("title") or ""),
                snapshot.get("year") if isinstance(snapshot.get("year"), int) else None,
                snapshot.get("poster_url"),
            ),
        }
        if title.media_type == "movie":
            entries.append(
                Entry(
                    slots_used=film_slots(runtime),
                    minutes=runtime,
                    reason=reason_for(title.services, "movie", runtime),
                    **common,
                )
            )
            continue
        upcoming = plan_episodes((1, 1), season_counts(snapshot), runtime)
        entries.append(
            Entry(
                slots_used=1,
                minutes=runtime * len(upcoming),
                reason=reason_for(title.services, "tv", runtime),
                season=1,
                episode=1,
                episodes=len(upcoming),
                **common,
            )
        )
    entries.sort(key=lambda e: (-e.score, str(e.snapshot.get("title")), e.tmdb_id))
    return entries


def pack(carries: Sequence[Entry], candidates: Sequence[Entry]) -> list[Entry]:
    """Fill `CAPACITY` slots: carry-overs in order, then candidates in the
    order given, each only if it fits what is left. A carry-over that no
    longer fits waits (it is not dropped from the log, only from this week)."""
    left = CAPACITY
    chosen: list[Entry] = []
    seen: set[Key] = set()
    for entry in [*carries, *candidates]:
        key = (entry.media_type, entry.tmdb_id)
        if left == 0:
            break
        if key in seen or entry.slots_used > left:
            continue
        chosen.append(entry)
        seen.add(key)
        left -= entry.slots_used
    return chosen


def pick_swap(
    candidates: Sequence[Entry], slots_used: int, taken: set[Key]
) -> Entry | None:
    """The replacement for a queue entry that takes `slots_used` slots (#1070):
    the first of `candidates` (best score first, as `candidate_entries` returns
    them) that takes no more slots and is not in `taken` (the titles already
    queued, and the ones the log has finished or is carrying). None when no one
    fits, so a swap never makes the week longer."""
    for entry in candidates:
        if (
            entry.slots_used <= slots_used
            and (entry.media_type, entry.tmdb_id) not in taken
        ):
            return entry
    return None


def plan(
    titles: Sequence[LogTitle],
    pool: Sequence[PoolTitle],
    taste: Taste,
    today: date,
) -> Plan:
    """The whole pure build: classify the log, score the pool, pack."""
    services = {(p.media_type, p.tmdb_id): p.services for p in pool}
    snapshots = {(p.media_type, p.tmdb_id): p.snapshot for p in pool}
    carries, excluded = classify(titles, services, snapshots)
    entries = pack(carries, candidate_entries(pool, taste, today, excluded))
    carried = sum(1 for e in entries if e.kind == "carry")
    return Plan(entries, carried, len(entries) - carried)


async def load_log_titles(session: AsyncSession) -> list[LogTitle]:
    by_title: dict[uuid.UUID, list[LogWatch]] = {}
    for watch in await session.scalars(select(Watch)):
        by_title.setdefault(watch.title_id, []).append(
            LogWatch(watch.watched_on, watch.minutes_in, watch.season, watch.episode)
        )
    return [
        LogTitle(
            id=row.id,
            media_type=row.media_type,
            tmdb_id=row.tmdb_id,
            title=row.title,
            year=row.year,
            poster_url=row.poster_url,
            snapshot=row.snapshot or {},
            state=row.state,
            seen_before=row.seen_before,
            item_id=row.item_id,
            watches=tuple(by_title.get(row.id, ())),
        )
        for row in await session.scalars(select(WatchTitle))
    ]


async def load_pool(session: AsyncSession) -> list[PoolTitle]:
    return [
        PoolTitle(
            row.media_type, row.tmdb_id, row.snapshot or {}, tuple(row.services or ())
        )
        for row in await session.scalars(select(StreamingPool))
    ]


@dataclass
class BuildResult:
    plan: Plan | None = None
    skipped: str | None = field(default=None)


async def build(session: AsyncSession, today: date) -> BuildResult:
    """Reads the log and the pool and plans the queue; writes nothing. An empty
    pool is `skipped`, so a bad pool week never empties the queue."""
    pool = await load_pool(session)
    if not pool:
        return BuildResult(skipped="pool empty")
    titles = await load_log_titles(session)
    taste = build_taste(await load_log_items(session), today)
    return BuildResult(plan=plan(titles, pool, taste, today))


async def replace_queue(
    session: AsyncSession, entries: Sequence[Entry], built_at: datetime
) -> None:
    """Swaps the stored queue for `entries` in one transaction and commits; on
    any error the transaction rolls back and the old queue stays."""
    try:
        await session.execute(delete(WatchQueueSlot))
        if entries:
            await session.execute(
                insert(WatchQueueSlot),
                [
                    {
                        "id": uuid.uuid4(),
                        "position": position,
                        "kind": entry.kind,
                        "media_type": entry.media_type,
                        "tmdb_id": entry.tmdb_id,
                        "title_id": entry.title_id,
                        "slots_used": entry.slots_used,
                        "season": entry.season,
                        "episode": entry.episode,
                        "episodes": entry.episodes,
                        "minutes": entry.minutes,
                        "score": entry.score,
                        "reason": entry.reason,
                        "services": list(entry.services),
                        "snapshot": entry.snapshot,
                        "status": "open",
                        "built_at": built_at,
                    }
                    for position, entry in enumerate(entries, start=1)
                ],
            )
        await session.commit()
    except Exception:
        await session.rollback()
        raise
