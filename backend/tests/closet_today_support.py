"""Shared Today test setup: build `TodayDeps` and install the router on a test app."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import date
from typing import Any

from fastapi import FastAPI

from closet.routes import owner_today
from closet.today import routes as today_routes
from closet.today.deps import TodayDeps
from llm import LLMProvider


def today_deps(
    *,
    provider_factory: Callable[[], LLMProvider] | None = None,
    judgement_factory: Callable[[], LLMProvider] | None = None,
    lock: asyncio.Lock | None = None,
    today: Callable[[], date] = owner_today,
) -> TodayDeps:
    """`TodayDeps` for a test; the lock defaults to a fresh one."""
    return TodayDeps(
        provider_factory=provider_factory,
        judgement_factory=judgement_factory,
        lock=lock or asyncio.Lock(),
        today=today,
    )


def install_today(app: FastAPI, factory: Any, **kw: Any) -> TodayDeps:
    """Set the app's session factory, build deps from `kw`, install the router."""
    app.state.session_factory = factory
    deps = today_deps(**kw)
    today_routes.install(app, deps)
    return deps


def patch_job_clock(monkeypatch: Any, clock: Any) -> None:
    """Replace the `time` the nightly job reads: `jobs` sets the run's deadline
    from it and `plan` measures what is left of it, so both are patched."""
    from closet.today import jobs, plan

    monkeypatch.setattr(jobs, "time", clock)
    monkeypatch.setattr(plan, "time", clock)
