"""Play Next routes: three picks from the backlog, and what the owner says.

The scoring is picker.py's, and pure. This module only loads rows and events,
turns them into picker's plain data, and records what was shown. A pick request
is a POST because it writes: each game returned is recorded as shown, at most
once per game per UTC day, which is what the staleness decay counts.
"""

from __future__ import annotations

import logging
import random
import uuid
from collections.abc import Sequence
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from comics.domain import held_ranges, owned_set, read_state
from comics.store import load_holds_many
from continuing import ContinuingCard, build_continuing
from core.auth import require_admin
from core.deps import get_session
from models import (
    Item,
    ItemStatus,
    ItemType,
    OwnedFormat,
    PickAction,
    PickEvent,
    Watch,
    WatchTitle,
)
from shelf import playthroughs as playthroughs
from shelf.facets import snapshot_tags
from shelf.picker import PickerEvent, PickerItem, PickRequest, PlayRecord, recommend
from shelf.playthroughs import Run, runs_with_journal
from watch_log import progress_count

logger = logging.getLogger(__name__)

Mood = Literal["cozy", "story", "action", "creepy", "brainy", "chaotic"]

# Every rule but "never" looks back at most this far (stalled games, 30 days).
EVENT_WINDOW = timedelta(days=30)


class PickNextIn(BaseModel):
    """What the owner asked for; `exclude` is the current reroll's picks."""

    # The retired `time` field is refused, not quietly read as any size.
    model_config = ConfigDict(extra="forbid")

    type: Literal["game", "comic", "movie"] = "game"
    size: Literal["any", "short", "medium", "long"] = "any"
    moods: list[Mood] = []
    platforms: list[int] = []
    exclude: list[uuid.UUID] = Field(default=[], max_length=200)


class PickItemOut(BaseModel):
    id: uuid.UUID
    title: str
    year: int | None
    cover_url: str | None
    type: str
    platform: str | None
    genres: list[str]
    time_to_beat_hours: float | None


class PickOut(BaseModel):
    # None for an unlabelled pick: a diverse second or third with no slot.
    slot: str | None
    slot_label: str | None
    score: float
    reasons: list[str]
    item: PickItemOut


class PickNextOut(BaseModel):
    picks: list[PickOut]
    candidate_count: int
    profile_size: int


class ContinuingOut(BaseModel):
    """The owner's games in progress, private ones included, in the public
    card's shape (continuing.py), for admin Play Next's Continue cards."""

    cards: list[ContinuingCard]


class SkippedTodayOut(BaseModel):
    item_ids: list[uuid.UUID]


class PickEventIn(BaseModel):
    """The owner's answer to a card. Pins go through /api/items/{id}/pin."""

    item_id: uuid.UUID
    action: Literal["skipped", "never"]


def _strings(value: object) -> tuple[str, ...]:
    if not isinstance(value, list):
        return ()
    return tuple(str(entry) for entry in value if entry)


def _number(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value)


def _community_score(source: str | None, snapshot: dict) -> float | None:
    """The snapshot's community score on picker.quality's 0-100 scale.

    IGDB's is already 0-100. TMDB's vote_average is 0-10, and a film nobody
    has voted on reads 0.0, which is no score at all, not the worst one.
    """
    score = _number(snapshot.get("community_score"))
    if source != "tmdb" or score is None:
        return score
    return score * 10 if _number(snapshot.get("community_votes")) else None


def to_picker_item(
    item: Item,
    paused_on: date | None = None,
    journal_minutes: int = 0,
    run_started_on: date | None = None,
    play: PlayRecord | None = None,
    read_marks: int = 0,
    held: list[dict] | None = None,
    seen_before: bool = False,
) -> PickerItem:
    """A row as picker's plain data, reading the snapshot defensively.

    `paused_on`, `journal_minutes` and `run_started_on` describe the open
    run; only Play Next passes them (open_run_details), for a paused game's
    Pick it back up and a stalled game's start. `play` is the item's whole
    record (load_play_records), for the engine's weights. `held` is a comic's
    owned volumes' `held_ranges` (load_holds_many); a comic passed without it
    counts only its loose issues. `seen_before` is a linked film's title being
    rated with no dated watch: its item stays `backlog`, so it is read as
    `finished` here (an abandoned or finished item keeps its own status).
    """
    snapshot = item.source_metadata or {}
    issues_owned_count = issues_read = issues_span = None
    if item.type == ItemType.COMIC:
        owned_issues = owned_set(item.issues_owned, held)
        issues_owned_count = len(owned_issues)
        # Read is per book (comics 5c): the marks, or read_to for a row
        # they have not reached, whichever counts more.
        issues_read = max(read_marks, read_state(item.read_to, owned_issues).read)
        if owned_issues:
            issues_span = max(owned_issues) - min(owned_issues) + 1
    time_to_beat = snapshot.get("time_to_beat")
    normally = (
        _number(time_to_beat.get("normally"))
        if isinstance(time_to_beat, dict)
        else None
    )
    return PickerItem(
        id=str(item.id),
        title=item.title,
        type=item.type.value,
        status=(
            "finished"
            if seen_before
            and item.status not in (ItemStatus.FINISHED, ItemStatus.ABANDONED)
            else item.status.value
        ),
        owned=item.owned_format != OwnedFormat.NONE,
        rating=item.rating,
        favorite=item.favorite,
        pinned=item.pinned_at is not None,
        external_id=item.external_id if item.external_source == "igdb" else None,
        year=item.year,
        cover_url=item.cover_url,
        platform_id=item.platform_id,
        platform=item.platform,
        creator=item.creator,
        genres=_strings(snapshot.get("genres")),
        themes=_strings(snapshot.get("themes")),
        keywords=_strings(snapshot.get("keywords")),
        game_modes=_strings(snapshot.get("game_modes")),
        player_perspectives=_strings(snapshot.get("player_perspectives")),
        similar_games=_strings(snapshot.get("similar_games")),
        community_score=_community_score(item.external_source, snapshot),
        time_to_beat_hours=normally,
        release_date=item.release_date,
        acquired_at=item.acquired_at,
        started_at=item.started_at,
        finished_at=item.finished_at,
        paused_on=paused_on,
        journal_minutes=journal_minutes,
        run_started_on=run_started_on,
        source=item.external_source,
        # Curated tags feed facets for a comic, and for a game only once the
        # owner saved them: IGDB stays a game's source, so the backfill does
        # not shift its picks (Tactical reads as tactics, not strategy).
        tags=snapshot_tags(
            snapshot,
            item.tags if item.type == ItemType.COMIC or item.tags_edited else None,
        ),
        issues_owned_count=issues_owned_count,
        issues_read=issues_read,
        issues_span=issues_span,
        runtime_minutes=_number(snapshot.get("runtime_minutes")),
        play=play,
    )


def _season_counts(snapshot: dict) -> dict[int, int]:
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


def _state_status(title: WatchTitle, watches: Sequence[Watch]) -> str:
    """The picker status of a log title: a show's `dropped` is `abandoned`; a
    seen-before title is `finished`, so it carries the finished weight."""
    if title.media_type == "tv":
        if title.state is not None:
            return {"dropped": "abandoned", "watching": "active"}.get(
                title.state, title.state
            )
        if title.seen_before:
            return "finished"
        return "active" if watches else "backlog"
    if title.seen_before or any(watch.minutes_in is None for watch in watches):
        return "finished"
    return "paused" if watches else "backlog"


def to_log_picker_item(title: WatchTitle, watches: Sequence[Watch]) -> PickerItem:
    """A watch-log title as picker's plain data (#1067).

    Never owned, so no strategy pool holds it: it is taste, not a candidate.
    The facets are the TMDB snapshot's, through the same `snapshot_tags`.
    """
    snapshot = title.snapshot or {}
    status = _state_status(title, watches)
    is_tv = title.media_type == "tv"
    dates = sorted(watch.watched_on for watch in watches)
    if status == "finished" and is_tv:
        finished_at = dates[-1] if dates else None
    elif status == "finished":
        done = [w.watched_on for w in watches if w.minutes_in is None]
        finished_at = max(done) if done else None
    else:
        finished_at = None
    episodes_watched = episodes_total = None
    if is_tv:
        counts = _season_counts(snapshot)
        logged = [
            (w.season, w.episode)
            for w in watches
            if w.season is not None and w.episode is not None
        ]
        episodes_watched = progress_count(logged, counts)
        total = _number(snapshot.get("number_of_episodes"))
        episodes_total = int(total or 0) or sum(counts.values()) or None
    return PickerItem(
        id=str(title.id),
        title=title.title,
        type=title.media_type,
        status=status,
        owned=False,
        rating=title.rating,
        favorite=False,
        pinned=False,
        external_id=None,
        year=title.year,
        cover_url=title.poster_url,
        platform_id=None,
        platform=None,
        creator=None,
        genres=_strings(snapshot.get("genres")),
        themes=(),
        keywords=_strings(snapshot.get("keywords")),
        game_modes=(),
        player_perspectives=(),
        similar_games=(),
        community_score=_community_score("tmdb", snapshot),
        time_to_beat_hours=None,
        release_date=None,
        acquired_at=None,
        started_at=dates[0] if dates else None,
        finished_at=finished_at,
        source="tmdb",
        tags=snapshot_tags(snapshot),
        runtime_minutes=_number(
            snapshot.get("episode_runtime_minutes" if is_tv else "runtime_minutes")
        ),
        episodes_watched=episodes_watched,
        episodes_total=episodes_total,
    )


async def load_seen_before_item_ids(session: AsyncSession) -> set[uuid.UUID]:
    """Items whose linked watch title is seen-before (rated, no dated watch)."""
    found = await session.execute(
        select(WatchTitle.item_id).where(
            WatchTitle.item_id.is_not(None), WatchTitle.seen_before.is_(True)
        )
    )
    return {item_id for item_id in found.scalars() if item_id is not None}


async def load_log_items(session: AsyncSession) -> list[PickerItem]:
    """The watch log's titles as picker items, for the admin taste profile.

    A film linked to a disc is left out: its item already carries the status,
    rating and facets, and reading both would count it twice (spike decision
    4). A title whose disc was deleted has no link left and is read again.
    """
    titles = list(
        (
            await session.execute(
                select(WatchTitle).where(WatchTitle.item_id.is_(None))
            )
        ).scalars()
    )
    if not titles:
        return []
    by_title: dict[uuid.UUID, list[Watch]] = {}
    for watch in (
        await session.execute(
            select(Watch).where(Watch.title_id.in_([t.id for t in titles]))
        )
    ).scalars():
        by_title.setdefault(watch.title_id, []).append(watch)
    return [to_log_picker_item(t, by_title.get(t.id, [])) for t in titles]


def play_record(runs: list[tuple[Run, int, int, date | None]]) -> PlayRecord:
    """One item's record from its runs and their journal totals."""
    return PlayRecord(
        hours=sum(minutes for _run, _days, minutes, _last in runs) / 60,
        sessions=sum(days for _run, days, _minutes, _last in runs),
        finished_runs=sum(1 for run, *_ in runs if run.outcome == "finished"),
        runs=len(runs),
        bounced=any(
            days == 1
            and (
                run.outcome == "abandoned"
                or (run.outcome is None and run.paused_on is not None)
            )
            for run, days, _minutes, _last in runs
        ),
    )


async def load_play_records(
    session: AsyncSession, item_ids: list[uuid.UUID]
) -> dict[uuid.UUID, PlayRecord]:
    """Every listed item's play record, in two queries (runs_with_journal)."""
    return {
        item_id: play_record(runs)
        for item_id, runs in (await runs_with_journal(session, item_ids)).items()
    }


async def open_run_details(
    session: AsyncSession, rows: list[Item]
) -> dict[uuid.UUID, tuple[date | None, int, date | None]]:
    """Each in-progress game's open run: (pause date, journal minutes, start).

    Pause date and minutes only for a paused game; the start for both, since
    `started_at` is the first run's and a replay's own start is on its run.
    """
    status = {row.id: row.status for row in rows}
    open_ids = [
        row.id for row in rows if row.status in (ItemStatus.ACTIVE, ItemStatus.PAUSED)
    ]
    details = {}
    for item_id, runs in (await runs_with_journal(session, open_ids)).items():
        for run, _days, minutes, _last in runs:
            if run.outcome is not None:
                continue
            if status[item_id] == ItemStatus.PAUSED:
                details[item_id] = (run.paused_on, minutes, run.started_on)
            else:
                details[item_id] = (None, 0, run.started_on)
    return details


router = APIRouter(
    prefix="/api/picker",
    tags=["picker"],
    dependencies=[Depends(require_admin)],
)


def _today_midnight() -> datetime:
    return datetime.combine(playthroughs.server_today(), time.min, tzinfo=UTC)


@router.post("/next", response_model=PickNextOut)
async def pick_next(
    payload: PickNextIn,
    session: AsyncSession = Depends(get_session),
) -> PickNextOut:
    """Three named picks, recorded as shown.

    No candidates is an answer, not an error: the page offers to drop the
    moods instead.
    """
    now = datetime.now(UTC)
    rows = list((await session.execute(select(Item))).scalars())
    open_runs = await open_run_details(session, rows)
    plays = await load_play_records(session, [row.id for row in rows])
    holds = await load_holds_many(
        session, [row.id for row in rows if row.type == ItemType.COMIC]
    )
    # "never" is permanent, so it is loaded whatever its age; every other
    # rule looks back a month at most.
    event_rows = (
        await session.execute(
            select(PickEvent).where(
                or_(
                    PickEvent.action == PickAction.NEVER,
                    PickEvent.created_at >= now - EVENT_WINDOW,
                )
            )
        )
    ).scalars()
    events = [
        PickerEvent(
            item_id=str(event.item_id),
            action=event.action.value,
            created_at=event.created_at,
        )
        for event in event_rows
    ]
    log_items = await load_log_items(session)
    seen_before = await load_seen_before_item_ids(session)
    request = PickRequest(
        type=payload.type,
        size=payload.size,
        moods=tuple(payload.moods),
        platforms=tuple(payload.platforms),
        exclude=tuple(str(item_id) for item_id in payload.exclude),
    )
    result = recommend(
        [
            to_picker_item(
                row,
                *open_runs.get(row.id, (None, 0, None)),
                play=plays.get(row.id),
                held=held_ranges(holds.get(row.id)),
                seen_before=row.id in seen_before,
            )
            for row in rows
        ]
        + log_items,
        events,
        request,
        now,
        random.Random(),
    )

    midnight = datetime.combine(now.date(), time.min, tzinfo=UTC)
    shown_today = {
        event.item_id
        for event in events
        if event.action == "shown" and event.created_at >= midnight
    }
    for pick in result.picks:
        if pick.item.id not in shown_today:
            session.add(
                PickEvent(
                    item_id=uuid.UUID(pick.item.id),
                    action=PickAction.SHOWN,
                    slot=pick.slot,
                )
            )
    await session.commit()
    logger.info(
        "play next: %s picks from %s candidates",
        len(result.picks),
        result.candidate_count,
    )

    return PickNextOut(
        picks=[
            PickOut(
                slot=pick.slot,
                slot_label=pick.slot_label,
                score=pick.score,
                reasons=list(pick.reasons),
                item=PickItemOut(
                    id=uuid.UUID(pick.item.id),
                    title=pick.item.title,
                    year=pick.item.year,
                    cover_url=pick.item.cover_url,
                    type=pick.item.type,
                    platform=pick.item.platform,
                    genres=list(pick.item.genres),
                    time_to_beat_hours=pick.item.time_to_beat_hours,
                ),
            )
            for pick in result.picks
        ],
        candidate_count=result.candidate_count,
        profile_size=result.profile_size,
    )


# No body: a 204 answers with an empty Response.
@router.post("/events", status_code=204, response_model=None)
async def record_event(
    payload: PickEventIn,
    session: AsyncSession = Depends(get_session),
) -> Response:
    """Records "not tonight" (a week out) or "never suggest"."""
    if await session.get(Item, payload.item_id) is None:
        raise HTTPException(status_code=404, detail="Not found")
    session.add(PickEvent(item_id=payload.item_id, action=PickAction(payload.action)))
    await session.commit()
    return Response(status_code=204)


# No body: a 204 answers with an empty Response.
@router.delete("/events/{item_id}/never", status_code=204, response_model=None)
async def restore(
    item_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
) -> Response:
    """Undoes "never suggest". Idempotent: restoring twice is fine."""
    await session.execute(
        delete(PickEvent).where(
            PickEvent.item_id == item_id, PickEvent.action == PickAction.NEVER
        )
    )
    await session.commit()
    return Response(status_code=204)


@router.get("/continuing", response_model=ContinuingOut)
async def continuing(
    session: AsyncSession = Depends(get_session),
) -> ContinuingOut:
    """Every owned game being played, most recent session first: the
    same builder as the public body, over private games too."""
    rows = list(
        (
            await session.execute(select(Item).where(Item.status == ItemStatus.ACTIVE))
        ).scalars()
    )
    cards = await build_continuing(session, rows, playthroughs.server_today())
    return ContinuingOut(cards=cards)


@router.get("/skipped-today", response_model=SkippedTodayOut)
async def skipped_today(
    session: AsyncSession = Depends(get_session),
) -> SkippedTodayOut:
    """The games answered "not tonight" since UTC midnight, for Tonight's
    owner view to leave out until the snapshot catches up."""
    item_ids = (
        await session.execute(
            select(PickEvent.item_id)
            .where(
                PickEvent.action == PickAction.SKIPPED,
                PickEvent.created_at >= _today_midnight(),
            )
            .distinct()
            .order_by(PickEvent.item_id)
        )
    ).scalars()
    return SkippedTodayOut(item_ids=list(item_ids))


# No body: a 204 answers with an empty Response.
@router.delete("/events/{item_id}/skipped", status_code=204, response_model=None)
async def undo_skip(
    item_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
) -> Response:
    """Undoes today's "not tonight". Earlier skips stand, so an Undo never
    reaches back past the day it was offered. Idempotent."""
    await session.execute(
        delete(PickEvent).where(
            PickEvent.item_id == item_id,
            PickEvent.action == PickAction.SKIPPED,
            PickEvent.created_at >= _today_midnight(),
        )
    )
    await session.commit()
    return Response(status_code=204)
