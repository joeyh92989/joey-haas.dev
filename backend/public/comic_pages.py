"""The comic page routes: GET /comic-issues and the per-item issues, issue and
volume pages.
"""

from __future__ import annotations

from fastapi import Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from public.deps import get_session, new_router
from public.issues import (
    PublicComicIndex,
    PublicIssuePage,
    PublicVolumePage,
    PublicWall,
    build_issue_page,
    build_volume_page,
    build_wall,
    load_comic_index,
)
from public.shaping import _resolve_key
from shelf import playthroughs

router = new_router()


@router.get("/comic-issues", response_model=list[PublicComicIndex])
async def public_comic_issues(
    session: AsyncSession = Depends(get_session),
) -> list[PublicComicIndex]:
    """The build's list of issue and edition pages (their link-preview
    heads): public series only, numbers that have a page, no state."""
    return await load_comic_index(session, playthroughs.server_today())


@router.get("/items/{item_id}/issues", response_model=PublicWall)
async def public_wall(
    item_id: str, session: AsyncSession = Depends(get_session)
) -> PublicWall:
    """The cover wall of one public comic series: its issues and editions."""
    wall = await build_wall(
        session, await _resolve_key(session, item_id), playthroughs.server_today()
    )
    if wall is None:
        raise HTTPException(status_code=404, detail="Not found")
    return wall


@router.get("/items/{item_id}/issues/{number}", response_model=PublicIssuePage)
async def public_issue_page(
    item_id: str,
    number: str,
    session: AsyncSession = Depends(get_session),
) -> PublicIssuePage:
    """One issue of a public comic series; 404 past the run or for a
    non-number."""
    if len(number) > 4 or not (number.isascii() and number.isdigit()):
        raise HTTPException(status_code=404, detail="Not found")
    page = await build_issue_page(
        session,
        await _resolve_key(session, item_id),
        int(number),
        playthroughs.server_today(),
    )
    if page is None:
        raise HTTPException(status_code=404, detail="Not found")
    return page


@router.get(
    "/items/{item_id}/volumes/{slug}",
    response_model=PublicVolumePage,
    response_model_exclude_unset=True,
)
async def public_volume_page(
    item_id: str,
    slug: str,
    session: AsyncSession = Depends(get_session),
) -> PublicVolumePage:
    """One owned volume (book) of a public comic title. Private, unknown
    and not-owned all answer the same 404."""
    page = await build_volume_page(
        session,
        await _resolve_key(session, item_id),
        slug,
        playthroughs.server_today(),
    )
    if page is None:
        raise HTTPException(status_code=404, detail="Not found")
    return page
