"""Characterization of `commit_sitting`'s write order (#1119).

Pins what the transaction does and in which order, so the module can be split
into a package without a change of behaviour. Statements are reduced to
(verb, table) pairs; consecutive repeats collapse, so batch chunking cannot
make a list brittle."""

from __future__ import annotations

import re
import uuid
from datetime import date

import pytest
from sqlalchemy import event, func, select

from intake.commit import (
    NOTHING_TO_ADD,
    PHOTOS_STILL_WAITING,
    SITTING_GONE,
    NothingToAdd,
    PhotosStillWaiting,
    SittingGone,
    commit_sitting,
)
from models import (
    ComicVolume,
    Garment,
    IntakeArea,
    IntakeEntry,
    IntakeEntryState,
    IntakePhotoState,
    IntakeSitting,
    Item,
)
from tests.test_intake_commit import (
    TRADE,
    _add_photos,
    _count,
    _items,
    _match,
    _seed,
    _seed_series,
    _series,
    _typed,
)

S = IntakeEntryState
TODAY = date(2026, 11, 10)

_VERB = re.compile(r"^\s*(INSERT INTO|UPDATE|DELETE FROM)\s+(\w+)", re.I)
_LOCK = re.compile(r"FROM\s+intake_sittings\b.*\bFOR UPDATE\b", re.I | re.S)


def _reduce(statement: str) -> tuple[str, str] | None:
    if (found := _VERB.match(statement)) is not None:
        verb = {"INSERT INTO": "INSERT", "UPDATE": "UPDATE", "DELETE FROM": "DELETE"}[
            found.group(1).upper()
        ]
        return verb, found.group(2)
    if _LOCK.search(statement):
        return "LOCK", "intake_sittings"
    return None


def _collapse(pairs: list[tuple[str, str]]) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for pair in pairs:
        if not out or out[-1] != pair:
            out.append(pair)
    return out


class Recorder:
    def __init__(self, engine) -> None:
        self.engine = engine.sync_engine
        self.raw: list[tuple[str, str]] = []

    def _on(self, conn, cursor, statement, parameters, context, executemany):
        if (pair := _reduce(statement)) is not None:
            self.raw.append(pair)

    def __enter__(self) -> Recorder:
        event.listen(self.engine, "before_cursor_execute", self._on)
        return self

    def __exit__(self, *exc) -> None:
        event.remove(self.engine, "before_cursor_execute", self._on)

    @property
    def writes(self) -> list[tuple[str, str]]:
        return _collapse([p for p in self.raw if p[0] != "LOCK"])

    @property
    def order(self) -> list[tuple[str, str]]:
        return _collapse(self.raw)


async def _run(factory, engine, sitting_id, *, commit=True):
    """commit_sitting in a session of its own, recording statements. The
    caller's commit is inside the recording: the sitting's own delete (and its
    entries' cascade) only reaches the database at that flush."""
    async with factory() as session:
        with Recorder(engine) as rec:
            outcome = await commit_sitting(session, sitting_id, today=TODAY)
            during = list(rec.writes)
            if commit and not outcome.refused:
                await session.commit()
            else:
                await session.rollback()
    return outcome, rec, during


async def _states(factory) -> list[str]:
    async with factory() as session:
        return sorted(
            state.value
            for state in (await session.scalars(select(IntakeEntry.state))).all()
        )


async def _titles(factory) -> list[str]:
    return [item.title for item in await _items(factory)]


# Observed order of (verb, table), consecutive repeats collapsed. The sitting's
# own delete cascades to its entries in the database, so a fully cleared
# sitting shows no entry delete.
# The mixed sitting's TMDB movie links to a watch title: the title is created,
# updated, and then the item is linked to it, all before the comic writes.
EXPECTED_MIXED: list[tuple[str, str]] = [
    ("LOCK", "intake_sittings"),
    ("INSERT", "items"),
    ("INSERT", "watch_titles"),
    ("UPDATE", "watch_titles"),
    ("UPDATE", "items"),
    ("INSERT", "comic_issues"),
    ("DELETE", "intake_entries"),
]
EXPECTED_OWNED: list[tuple[str, str]] = [
    ("LOCK", "intake_sittings"),
    ("DELETE", "intake_sittings"),
]
EXPECTED_NEW_SERIES: list[tuple[str, str]] = [
    ("LOCK", "intake_sittings"),
    ("INSERT", "items"),
    ("INSERT", "comic_issues"),
    ("INSERT", "comic_volumes"),
    ("INSERT", "comic_volume_collects"),
    ("INSERT", "comic_issues"),
    ("DELETE", "intake_sittings"),
]
EXPECTED_GAIN: list[tuple[str, str]] = [
    ("LOCK", "intake_sittings"),
    ("UPDATE", "items"),
    ("INSERT", "comic_issues"),
    ("DELETE", "intake_sittings"),
]
EXPECTED_NOTHING: list[tuple[str, str]] = [
    ("LOCK", "intake_sittings"),
    ("INSERT", "comic_issues"),
    ("DELETE", "intake_sittings"),
]
EXPECTED_GARMENT: list[tuple[str, str]] = [
    ("LOCK", "intake_sittings"),
    ("INSERT", "garments"),
    ("DELETE", "intake_sittings"),
]


@pytest.mark.asyncio
async def test_mixed_sitting_write_order(sessionmaker_for_test, engine):
    f = sessionmaker_for_test
    await _seed_series(f, issues_owned="1–2", n=8)
    sitting_id = await _seed(
        f,
        entries=[
            ("game", S.EXACT, {}, _match(1)),
            (
                "movie",
                S.EXACT,
                {"disc_format": "bluray"},
                _match(2, "tmdb", title="Heat"),
            ),
            ("comic", S.EXACT, {"issues_owned": "3-4"}, _series(8)),
            ("game", S.OWNED, {}, _match(3)),
            ("game", S.CHECK, {}, _match(4)),
        ],
    )
    outcome, rec, _ = await _run(f, engine, sitting_id)
    assert rec.order == EXPECTED_MIXED
    assert (outcome.added, outcome.already_owned, outcome.skipped_kept) == (2, 1, 1)
    assert (outcome.issues_added, outcome.refused) == (2, [])
    assert (outcome.series_new, outcome.volumes_new, outcome.titles_created) == (
        [],
        [],
        [],
    )
    assert len(outcome.created) == 2
    [grew] = outcome.series_grew
    assert (grew.added, grew.already, grew.after_owned_text) == ([3, 4], [], "1–4")
    # The kept entry holds the sitting open; the written and owned are gone.
    assert await _states(f) == ["check"]
    async with f() as session:
        assert await session.get(IntakeSitting, sitting_id) is not None
    rows = {item.title: item for item in await _items(f)}
    assert set(rows) == {"Game 1", "Heat", "Waterworld"}
    assert rows["Heat"].disc_format is not None
    assert rows["Heat"].disc_format.value == "bluray"
    assert rows["Waterworld"].issues_owned == "1–4"


@pytest.mark.asyncio
async def test_only_owned_entries_delete_the_sitting_and_write_nothing_else(
    sessionmaker_for_test, engine
):
    f = sessionmaker_for_test
    sitting_id = await _seed(
        f,
        entries=[
            ("game", S.OWNED, {}, _match(1)),
            ("game", S.OWNED, {}, _match(1)),
        ],
    )
    outcome, rec, during = await _run(f, engine, sitting_id)
    assert during == []  # nothing is written until the flush at commit
    assert rec.order == EXPECTED_OWNED
    assert (outcome.added, outcome.already_owned, outcome.skipped_kept) == (0, 1, 0)
    assert await _count(f, IntakeSitting) == 0
    assert await _count(f, IntakeEntry) == 0
    assert await _count(f, Item) == 0


@pytest.mark.asyncio
async def test_new_comic_series_with_a_typed_book_write_order(
    sessionmaker_for_test, engine
):
    f = sessionmaker_for_test
    sitting_id = await _seed(f, entries=[("comic", S.READY, _typed(TRADE), _series(9))])
    outcome, rec, _ = await _run(f, engine, sitting_id)
    assert rec.order == EXPECTED_NEW_SERIES
    assert (outcome.added, outcome.already_owned, outcome.issues_added) == (1, 0, 0)
    [new] = outcome.series_new
    assert new["issues"] == [7] and new["books"] == [TRADE]
    assert new["volumes"] == [{"label": "Vol. 1", "kind": "trade"}]
    [volume] = outcome.volumes_new
    assert (volume["slug"], volume["title"], volume["title_created"]) == (
        "vol-1",
        "Waterworld",
        True,
    )
    assert [t["title"] for t in outcome.titles_created] == ["Waterworld"]
    assert await _count(f, ComicVolume) == 1
    assert await _count(f, IntakeSitting) == 0


@pytest.mark.asyncio
async def test_existing_series_gaining_issues_writes_in_order(
    sessionmaker_for_test, engine
):
    f = sessionmaker_for_test
    await _seed_series(f, issues_owned="1–2", n=8)
    sitting_id = await _seed(
        f, entries=[("comic", S.EXACT, {"issues_owned": "3"}, _series(8))]
    )
    outcome, rec, _ = await _run(f, engine, sitting_id)
    assert rec.order == EXPECTED_GAIN
    assert (outcome.added, outcome.already_owned, outcome.issues_added) == (0, 0, 1)
    assert outcome.created == []
    [row] = await _items(f)
    assert row.issues_owned == "1–3"


@pytest.mark.asyncio
async def test_existing_series_gaining_nothing_is_already_owned(
    sessionmaker_for_test, engine
):
    f = sessionmaker_for_test
    await _seed_series(f, issues_owned="1–4", n=8)
    sitting_id = await _seed(
        f, entries=[("comic", S.EXACT, {"issues_owned": "1"}, _series(8))]
    )
    outcome, rec, _ = await _run(f, engine, sitting_id)
    assert rec.order == EXPECTED_NOTHING
    assert (outcome.added, outcome.already_owned, outcome.issues_added) == (0, 1, 0)
    [grew] = outcome.series_grew
    assert (grew.added, grew.already) == ([], [1])
    [row] = await _items(f)
    assert row.issues_owned == "1–4"


@pytest.mark.asyncio
async def test_a_refused_entry_writes_nothing_and_persists_nothing(
    sessionmaker_for_test, engine
):
    f = sessionmaker_for_test
    sitting_id = await _seed(
        f,
        entries=[
            ("game", S.EXACT, {}, _match(5)),
            ("movie", S.TYPED, {"year": 1999}, None),
        ],
    )
    async with f() as session:
        movie_id = await session.scalar(
            select(IntakeEntry.id).where(IntakeEntry.kind == "movie")
        )
    outcome, rec, during = await _run(f, engine, sitting_id)
    [refusal] = outcome.refused
    assert refusal.entry_id == movie_id
    assert refusal.field == "title"
    assert refusal.message == "Input should be a valid string"
    assert (outcome.added, outcome.already_owned, outcome.issues_added) == (0, 0, 0)
    assert rec.order == [("LOCK", "intake_sittings")]
    assert during == []
    assert await _count(f, Item) == 0
    assert await _states(f) == ["exact", "typed"]


@pytest.mark.asyncio
async def test_a_bad_issue_range_is_refused_on_its_entry_before_any_write(
    sessionmaker_for_test, engine
):
    f = sessionmaker_for_test
    sitting_id = await _seed(
        f,
        entries=[
            ("game", S.EXACT, {}, _match(6)),
            ("comic", S.TYPED, {"title": "Saga", "issues_owned": "one to five"}, None),
        ],
    )
    async with f() as session:
        comic_id = await session.scalar(
            select(IntakeEntry.id).where(IntakeEntry.kind == "comic")
        )
    outcome, rec, _ = await _run(f, engine, sitting_id)
    [refusal] = outcome.refused
    assert refusal.entry_id == comic_id
    assert refusal.field == "issues_owned"
    assert (
        refusal.message == "Issues owned: 'one to five' is not an issue number or range"
    )
    assert rec.order == [("LOCK", "intake_sittings")]
    assert await _count(f, Item) == 0


@pytest.mark.asyncio
async def test_a_sitting_that_is_gone_raises_sitting_gone(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        with pytest.raises(SittingGone):
            await commit_sitting(session, uuid.uuid4(), today=TODAY)
    assert "already been added or discarded" in SITTING_GONE


@pytest.mark.asyncio
async def test_only_kept_entries_raise_nothing_to_add(sessionmaker_for_test):
    sitting_id = await _seed(
        sessionmaker_for_test, entries=[("game", S.CHECK, {}, _match(1))]
    )
    async with sessionmaker_for_test() as session:
        with pytest.raises(NothingToAdd) as raised:
            await commit_sitting(session, sitting_id, today=TODAY)
    assert type(raised.value) is NothingToAdd
    assert raised.value.detail == NOTHING_TO_ADD
    assert NOTHING_TO_ADD == (
        "Nothing in this sitting is ready to add yet; the rest is still to check."
    )


@pytest.mark.asyncio
async def test_no_entries_with_waiting_photos_raise_photos_still_waiting(
    sessionmaker_for_test,
):
    sitting_id = await _seed(sessionmaker_for_test)
    await _add_photos(sessionmaker_for_test, sitting_id, [IntakePhotoState.UPLOADED])
    async with sessionmaker_for_test() as session:
        with pytest.raises(PhotosStillWaiting) as raised:
            await commit_sitting(session, sitting_id, today=TODAY)
    assert isinstance(raised.value, NothingToAdd)
    assert raised.value.detail == PHOTOS_STILL_WAITING
    assert PHOTOS_STILL_WAITING == (
        "Nothing in this sitting is ready to add yet; its photos are still being read."
    )


@pytest.mark.asyncio
async def test_a_typed_garment_writes_a_garment_insert(sessionmaker_for_test, engine):
    f = sessionmaker_for_test
    sitting_id = await _seed(
        f,
        area=IntakeArea.CLOSET,
        entries=[
            ("garment", S.TYPED, {"name": "Grey wool coat", "category": "outer"}, None)
        ],
    )
    outcome, rec, _ = await _run(f, engine, sitting_id)
    assert rec.order == EXPECTED_GARMENT
    assert (outcome.added, outcome.already_owned, outcome.refused) == (1, 0, [])
    async with f() as session:
        names = [str(n) for n in (await session.scalars(select(Garment.name))).all()]
    assert names == ["Grey wool coat"]
    assert await _count(f, IntakeSitting) == 0


@pytest.mark.asyncio
async def test_commit_sitting_never_commits(sessionmaker_for_test):
    f = sessionmaker_for_test
    sitting_id = await _seed(f, entries=[("game", S.EXACT, {}, _match(1))])
    commits: list[int] = []
    async with f() as session:
        event.listen(session.sync_session, "after_commit", lambda s: commits.append(1))
        outcome = await commit_sitting(session, sitting_id, today=TODAY)
        assert outcome.added == 1
        assert commits == []
        # Another connection sees the shelf as it was: no item, sitting intact.
        async with f() as other:
            assert await other.scalar(select(func.count()).select_from(Item)) == 0
            assert await other.get(IntakeSitting, sitting_id) is not None
        await session.rollback()
    assert commits == []
    assert await _count(f, Item) == 0
    assert await _count(f, IntakeSitting) == 1
