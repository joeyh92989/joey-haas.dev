"""The #554 data script: seeds style words and the weekly pattern, once."""

import importlib.util
import sys
from pathlib import Path

import pytest
from sqlalchemy import select

from closet_routes import DEFAULT_WEEK
from models import ClosetProfile

SCRIPT = Path(__file__).parents[1] / "scripts" / "seed_closet_profile.py"
spec = importlib.util.spec_from_file_location("seed_closet_profile", SCRIPT)
script = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = script
spec.loader.exec_module(script)

pytestmark = pytest.mark.asyncio


async def _profile(sessionmaker) -> ClosetProfile | None:
    async with sessionmaker() as session:
        return await session.scalar(select(ClosetProfile))


async def _seed(sessionmaker, apply: bool):
    async with sessionmaker() as session:
        return await script.seed(session, apply)


async def _store(sessionmaker, **fields) -> None:
    async with sessionmaker() as session:
        session.add(ClosetProfile(id=1, **fields))
        await session.commit()


async def test_a_dry_run_writes_nothing(sessionmaker_for_test):
    await _store(sessionmaker_for_test, weekly_occasions=list(DEFAULT_WEEK))
    report = await _seed(sessionmaker_for_test, apply=False)
    assert [outcome for _, outcome, _, _ in report] == ["set", "set"]
    row = await _profile(sessionmaker_for_test)
    assert row.style_words == [] and row.weekly_occasions == DEFAULT_WEEK


async def test_a_dry_run_creates_no_row(sessionmaker_for_test):
    await _seed(sessionmaker_for_test, apply=False)
    assert await _profile(sessionmaker_for_test) is None


async def test_apply_sets_both_fields_and_creates_a_missing_row(sessionmaker_for_test):
    await _seed(sessionmaker_for_test, apply=True)
    row = await _profile(sessionmaker_for_test)
    assert row.style_words == script.STYLE_WORDS
    assert row.weekly_occasions == [
        "wfh", "office", "office", "office", "wfh", "weekend", "weekend",
    ]  # fmt: skip


async def test_apply_over_the_default_week_and_empty_words(sessionmaker_for_test):
    await _store(sessionmaker_for_test, weekly_occasions=list(DEFAULT_WEEK))
    await _seed(sessionmaker_for_test, apply=True)
    row = await _profile(sessionmaker_for_test)
    assert row.weekly_occasions == script.WEEK
    assert row.style_words == script.STYLE_WORDS


async def test_a_second_apply_changes_nothing(sessionmaker_for_test):
    await _seed(sessionmaker_for_test, apply=True)
    first = await _profile(sessionmaker_for_test)
    report = await _seed(sessionmaker_for_test, apply=True)
    assert [outcome for _, outcome, _, _ in report] == ["kept", "kept"]
    second = await _profile(sessionmaker_for_test)
    assert second.updated_at == first.updated_at


async def test_edited_values_are_kept(sessionmaker_for_test):
    edited_week = ["office"] * 4 + ["wfh"] + ["weekend"] * 2
    await _store(
        sessionmaker_for_test,
        style_words=["minimal"],
        weekly_occasions=edited_week,
    )
    report = await _seed(sessionmaker_for_test, apply=True)
    assert [outcome for _, outcome, _, _ in report] == ["kept", "kept"]
    row = await _profile(sessionmaker_for_test)
    assert row.style_words == ["minimal"]
    assert row.weekly_occasions == edited_week


async def test_dislikes_are_never_touched(sessionmaker_for_test):
    await _store(sessionmaker_for_test, dislikes=["logos", "itchy wool"])
    await _seed(sessionmaker_for_test, apply=True)
    row = await _profile(sessionmaker_for_test)
    assert row.dislikes == ["logos", "itchy wool"]
    assert row.style_words == script.STYLE_WORDS
