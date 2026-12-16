"""The tag routes: POST /tag (Tag now) and POST /jobs/tag (the nightly step)."""

from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import Any

from fastapi import (
    Depends,
)
from sqlalchemy.ext.asyncio import AsyncSession

from closet import tag as closet_tag
from closet.schemas import (
    TagJobOut,
    TagNowOut,
)
from closet.wardrobe.base import DEFAULT_TAG_BUDGET
from closet.wardrobe.deps import ClosetDeps, get_deps, get_session, new_router
from closet.wardrobe.profile_rules import load_profile
from closet.wardrobe.tag_queue import (
    count_fill,
    count_new,
    count_retag,
    run_tagging,
    write_tag_status,
)
from core.deps import require_lock

logger = logging.getLogger(__name__)

router = new_router()


@router.post("/tag", response_model=TagNowOut)
async def tag_now(
    session: AsyncSession = Depends(get_session),
    deps: ClosetDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The page's Tag now: one batch, whatever the nightly budget says."""
    require_lock(deps.lock, detail="Tagging is already running")
    async with deps.lock:
        # One batch, and its photos one at a time if it is rejected.
        result = await run_tagging(
            session,
            deps.provider_factory,
            1 + closet_tag.BATCH_SIZE,
            batches=1,
            allow_retag=False,
        )
        return {
            "tagged": result["tagged"],
            "calls": result["calls"],
            "note": result["note"],
            "remaining": await count_new(session),
            "retag_remaining": await count_retag(session),
        }


@router.post("/jobs/tag", response_model=TagJobOut)
async def tag_job(
    session: AsyncSession = Depends(get_session),
    deps: ClosetDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The nightly step: batches until the profile's budget of calls is
    spent, a model error stops it, or the queue is empty. Writes its
    summary to `tag.last_run` whatever happened."""
    require_lock(deps.lock, detail="Tagging is already running")
    async with deps.lock:
        profile = await load_profile(session)
        budget = profile.tag_budget if profile is not None else DEFAULT_TAG_BUDGET
        at = datetime.now(UTC).isoformat()
        result = await run_tagging(session, deps.provider_factory, budget)
        remaining = await count_new(session)
        retag_remaining = await count_retag(session)
        fill_remaining = await count_fill(session)
        filled = result["filled"]
        retagged = result["retagged"]
        note = result["note"]
        if not note and result["calls"]:
            parts = []
            if filled or fill_remaining:
                parts.append(f"Blanks filled: {filled}, {fill_remaining} left")
            if retagged or retag_remaining:
                parts.append(
                    f"Formality re-tag: {retagged} done tonight, {retag_remaining} left"
                )
            note = " · ".join(parts) or None
        state = result["state"]
        summary = {
            "at": at,
            "state": state,
            "ok": state not in ("failed", "stopped"),
            "tagged": result["tagged"],
            "calls": result["calls"],
            "remaining": remaining,
            "filled": filled,
            "fill_remaining": fill_remaining,
            "retagged": retagged,
            "retag_remaining": retag_remaining,
            "note": note,
        }
        await write_tag_status(session, summary)
        logger.info("closet tag: %s", summary)
        return summary
