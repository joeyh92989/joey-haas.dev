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

from fastapi import APIRouter, Depends, HTTPException, Path
from pydantic import BaseModel
from sqlalchemy import case, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from items import require_admin
from models import PublicSubmission, SubmissionKind, SubmissionStatus

LIST_LIMIT = 200
# The id column is an int4; a larger path value would make the driver raise.
MAX_ID = 2**31 - 1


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
        body: DecisionIn,
        submission_id: int = Path(ge=1, le=MAX_ID),
        session: AsyncSession = Depends(get_session),
    ) -> PublicSubmission:
        # One statement: no read-then-write window for a row deleted between.
        decided_at = (
            None if body.status == SubmissionStatus.PENDING else datetime.now(UTC)
        )
        row = (
            await session.execute(
                update(PublicSubmission)
                .where(
                    PublicSubmission.id == submission_id,
                    PublicSubmission.status != body.status,
                )
                .values(status=body.status, decided_at=decided_at)
                .returning(PublicSubmission)
            )
        ).scalar_one_or_none()
        if row is None:
            # Nothing changed: the status already matches, or the id is gone.
            # An unchanged row keeps its decided_at.
            row = (
                await session.execute(
                    select(PublicSubmission).where(
                        PublicSubmission.id == submission_id
                    )
                )
            ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=404, detail="No such submission")
        await session.commit()
        return row

    return router
