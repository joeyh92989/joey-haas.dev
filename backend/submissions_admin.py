"""Admin moderation of visitor submissions (`public_submissions`, migration 0041).

The only code that reads the table back: the public route
(submissions.py) writes rows and never serves them. Every route sits behind
`require_admin`, which answers before the path or body is validated, so a
signed-out caller sees 401 whether the id exists or the body is well formed.

- `GET /api/submissions`: pending first, then newest first, at most LIST_LIMIT.
- `POST /api/submissions/{id}/decide`: `approved`, `rejected`, or `pending`
  (Undo). A decision stamps `decided_at`; `pending` clears it.
- `GET /api/submissions/count`: the pending total behind the Site badge.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from items import require_admin
from models import PublicSubmission, SubmissionKind, SubmissionStatus

LIST_LIMIT = 200


class SubmissionOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    kind: SubmissionKind
    title: str
    by_name: str | None
    message: str | None
    status: SubmissionStatus
    created_at: datetime
    decided_at: datetime | None


class SubmissionsOut(BaseModel):
    items: list[SubmissionOut]


class PendingOut(BaseModel):
    pending: int


class DecisionIn(BaseModel):
    status: SubmissionStatus


def create_submissions_admin_router(
    factory: async_sessionmaker[AsyncSession],
) -> APIRouter:
    router = APIRouter(
        prefix="/api/submissions",
        tags=["submissions"],
        dependencies=[Depends(require_admin)],
    )

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    @router.get("", response_model=SubmissionsOut)
    async def list_submissions(session: AsyncSession = Depends(get_session)) -> dict:
        pending_first = case(
            (PublicSubmission.status == SubmissionStatus.PENDING, 0), else_=1
        )
        rows = await session.scalars(
            select(PublicSubmission)
            .order_by(
                pending_first,
                PublicSubmission.created_at.desc(),
                PublicSubmission.id.desc(),
            )
            .limit(LIST_LIMIT)
        )
        return {"items": list(rows)}

    # Declared before the id route so "count" is never read as an id.
    @router.get("/count", response_model=PendingOut)
    async def count_pending(session: AsyncSession = Depends(get_session)) -> dict:
        pending = await session.scalar(
            select(func.count())
            .select_from(PublicSubmission)
            .where(PublicSubmission.status == SubmissionStatus.PENDING)
        )
        return {"pending": pending or 0}

    @router.post("/{submission_id}/decide", response_model=SubmissionOut)
    async def decide(
        submission_id: int,
        body: DecisionIn,
        session: AsyncSession = Depends(get_session),
    ) -> PublicSubmission:
        row = await session.get(PublicSubmission, submission_id)
        if row is None:
            raise HTTPException(status_code=404, detail="No such submission")
        row.status = body.status
        row.decided_at = (
            None if body.status == SubmissionStatus.PENDING else datetime.now(UTC)
        )
        await session.commit()
        await session.refresh(row)
        return row

    return router
