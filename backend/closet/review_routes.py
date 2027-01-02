"""Review: the cull's deck, its four outcomes, the season turn and due-back.

- **`GET /review`** is the whole page: the deck (`closet.domain.deck` over every
  garment, with the latest opinion batch attached to flagged pieces only),
  the four tiles, the season-turn banner, the packed garments due back,
  the listed garments awaiting Mark sold, the next turn for the empty state,
  and the profile's sizes (a listing draft falls back to them). Nothing is
  stored about the deck itself; it is recomputed.
  The tile "Sold or donated" counts garments, not decision rows: `gone`, with
  a latest decision (`closet/sales.py`) of `sold` or `donated` dated this year.
- **`GET` and `PATCH /garments/{id}/sale`** read and correct what a `gone`
  garment's current sale fetched; 404 when it has none. `null` clears the
  price.
- **The season turn** in force is the latest turn date on or before today
  (`closet.domain.current_turn`, from the profile). It is *open* until its banner
  is dismissed (`review.dismissed` in `closet_settings`, the turn's date):
  while open, out-of-season pieces are flagged and the banner offers Pack
  all. A Keep decided on or after the turn date keeps the piece out of the
  deck until the next turn.
- **Every outcome writes one `garment_decisions` row** (Keep `kept`, Pack
  away `packed` with its month, Sell `listed`, Donate `donated`, Mark sold
  `sold`) and moves the status (`packed`, `listed`, `gone`). Pack all
  writes one per garment; Unpack all only moves status (no outcome).
- **Mark sold** may record what the piece sold for (`sold_price` on its
  decision row, so Undo drops it with the row) and answers with it. The
  listed garments are read on their own: one with no category is listed too,
  though it is not in the deck, the tiles or due-back.
- **Writes lock their rows** (`SELECT … FOR UPDATE`) and check the status
  again under the lock, so two tabs or a double tap cannot both decide the
  same piece. Pack all leaves out a piece kept since the turn, as the deck
  and the banner do.
- **Undo** is one level deep: each write stores the prior and the new
  status and `back_on` of what it touched and the decision rows it wrote
  under `review.undo` with a fresh token, and `POST /undo` with that token
  puts them back and deletes those rows. A garment changed since (a hand
  edit) no longer matches the stored new state: it is left as it is, its
  decision row kept, and counted in the answer's `skipped`. A write that
  touches nothing stores no undo, so the last one survives it.
- **The Sunday opinion** (`POST /jobs/opinion`, a job route) asks the
  model once about the deck (`closet/opinion.py`) and replaces
  `opinion.batch`; a valid answer with no opinions stores an empty batch,
  while any failure keeps the last batch, stores nothing new, and writes
  the reason to `opinion.last_run`. A batch older than
  `OPINION_MAX_AGE_DAYS` is not shown.

Admin only, at the router, with its own lock for the job.
Spec and plan: docs/planning/2026-11-09-outfit-design.md (PR D, tasks 19-20).
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from closet import domain as closet
from closet import opinion as closet_opinion
from closet import sales
from closet.schemas import (
    ClosetCountsOut,
    DecisionOut,
    DismissOut,
    GarmentOut,
    MovedOut,
    OpinionJobOut,
    ReviewOut,
    SaleOut,
    SoldOut,
    UndoOut,
)
from closet.wardrobe.garment_out import garment_out
from closet.wardrobe.profile_rules import load_profile, profile_out
from closet.wardrobe.wash import derived_dirty, product_prices
from core.auth import require_admin
from core.clocks import OWNER_TZ, owner_today
from core.deps import (
    get_session,
    get_session_factory,
    put_setting,
    require_lock,
    state_of,
)
from db import scalar_count
from llm import LLMError, LLMProvider
from models import (
    ClosetSetting,
    Garment,
    GarmentDecision,
    GarmentImage,
    GarmentOutcome,
    GarmentStatus,
    Wear,
)
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)

OPINION_STATUS_KEY = "opinion.last_run"
OPINION_BATCH_KEY = "opinion.batch"
DISMISSED_KEY = "review.dismissed"
UNDO_KEY = "review.undo"
WORN_WINDOW_DAYS = 30
# One model call, inside nightly.yml's 300 s curl timeout for this step.
OPINION_BUDGET_S = 240
NO_UNDO = "That can no longer be undone"
# Three missed Sundays and the opinions describe a different deck.
OPINION_MAX_AGE_DAYS = 21
NO_CATEGORY = "Tag this piece first, or pick the month to bring it back"
# The season a turn closes, for the banner's sentence.
CLOSING = {"autumn": "summer", "spring": "winter"}

Outcome = Literal["keep", "pack", "sell", "donate"]
OUTCOMES: dict[str, tuple[GarmentOutcome, GarmentStatus | None]] = {
    "keep": (GarmentOutcome.KEPT, None),
    "pack": (GarmentOutcome.PACKED, GarmentStatus.PACKED),
    "sell": (GarmentOutcome.LISTED, GarmentStatus.LISTED),
    "donate": (GarmentOutcome.DONATED, GarmentStatus.GONE),
}


class DecisionIn(BaseModel):
    outcome: Outcome
    back_on: date | None = None  # Pack away's month; any day in it


# What it sold for, USD: above 0, up to 999999.99, two decimals at most.
SalePrice = Annotated[
    Decimal, Field(gt=0, lt=1_000_000, max_digits=8, decimal_places=2)
]


class SoldIn(BaseModel):
    sold_price: SalePrice | None = None


class SalePriceIn(BaseModel):
    # No default: a body that lost its price must not clear one.
    sold_price: SalePrice | None


class UndoIn(BaseModel):
    token: str


def _held(row: Garment, wears: int, last: date | None) -> closet.Held:
    owned = row.acquired_on or row.created_at.astimezone(OWNER_TZ).date()
    if row.category is None:
        # Every caller has checked the category; a bare read used to raise here.
        raise ValueError("garment has no category")
    return closet.Held(
        id=str(row.id),
        name=row.name or f"unnamed {row.category.value}",
        category=row.category.value,
        status=row.status.value,
        primary_color=row.primary_color,
        formality=row.formality,
        seasons=tuple(row.seasons or ()),
        notes=row.notes,
        owned_since=owned,
        wears_12mo=wears,
        last_worn=last,
        back_on=row.back_on,
    )


def _month_name(on: date) -> str:
    return closet.MONTH_NAMES[on.month - 1]


def _iso(on: date | None) -> str | None:
    return on.isoformat() if on else None


def _money(value: Decimal | None) -> str | None:
    return None if value is None else f"{value:.2f}"


def _stale_batch(batch: dict[str, Any], day: date) -> bool:
    """A batch from more than `OPINION_MAX_AGE_DAYS` ago, or undated."""
    try:
        on = date.fromisoformat(batch["batch_on"])
    except (KeyError, TypeError, ValueError):
        return bool(batch)
    return (day - on).days > OPINION_MAX_AGE_DAYS


@dataclass
class ReviewDeps:
    """What the review router needs beyond the session factory: the model
    (None means no model), the lock one opinion run holds, and today."""

    provider_factory: Callable[[], LLMProvider] | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    today: Callable[[], date] = owner_today


router = APIRouter(
    prefix="/api/closet",
    tags=["closet"],
    dependencies=[Depends(require_admin)],
)


def get_deps(request: Request) -> ReviewDeps:
    return state_of(request, "closet_review", "closet.review_routes.install(app, ...)")


def install(app: FastAPI, deps: ReviewDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set."""
    app.state.closet_review = deps
    app.include_router(router)


# --- reading ------------------------------------------------------------


async def _setting(session: AsyncSession, key: str) -> dict | None:
    row = await session.get(ClosetSetting, key)
    return row.value if row else None


async def _put(session: AsyncSession, key: str, value: dict[str, Any]) -> None:
    await put_setting(session, ClosetSetting, key, value)


async def _load(
    session: AsyncSession, day: date
) -> tuple[list[closet.Held], dict[str, Garment], dict[str, int], dict]:
    """Every tagged garment as the cull sees it, the rows by id, wears
    in twelve months by id, and the last-worn dates."""
    rows = (
        await session.scalars(
            select(Garment)
            .where(Garment.category.is_not(None))
            .order_by(Garment.created_at, Garment.id)
        )
    ).all()
    since = day - timedelta(days=closet.YEAR_DAYS)
    worn = (
        await session.execute(
            select(
                Wear.garment_id,
                func.count(Wear.id).filter(Wear.worn_on > since),
                func.max(Wear.worn_on),
            )
            .where(Wear.worn_on <= day)
            .group_by(Wear.garment_id)
        )
    ).all()
    wears = {str(g): count for g, count, _ in worn}
    last = {str(g): latest for g, _, latest in worn}
    held = [
        _held(row, wears.get(str(row.id), 0), last.get(str(row.id))) for row in rows
    ]
    return held, {str(row.id): row for row in rows}, wears, last


async def _turn_state(
    session: AsyncSession, day: date, profile: dict[str, Any]
) -> tuple[closet.Turn, bool]:
    turn = closet.current_turn(day, profile["spring_turn"], profile["autumn_turn"])
    dismissed = await _setting(session, DISMISSED_KEY)
    is_open = (dismissed or {}).get("turn_on") != turn.on.isoformat()
    return turn, is_open


async def _kept_since(session: AsyncSession, on: date) -> set[str]:
    ids = await session.scalars(
        select(GarmentDecision.garment_id).where(
            GarmentDecision.outcome == GarmentOutcome.KEPT,
            GarmentDecision.decided_on >= on,
        )
    )
    return {str(i) for i in ids}


async def _deck(
    session: AsyncSession, day: date
) -> tuple[list[closet.Flagged], list[closet.Held], dict[str, Garment], dict]:
    profile = profile_out(await load_profile(session))
    held, rows, wears, last = await _load(session, day)
    turn, is_open = await _turn_state(session, day, profile)
    kept = await _kept_since(session, turn.on)
    cards = closet.deck(held, day, is_open, kept)
    return (
        cards,
        held,
        rows,
        {
            "profile": profile,
            "turn": turn,
            "open": is_open,
            "kept": kept,
            "wears": wears,
            "last": last,
        },
    )


async def untagged_count(session: AsyncSession) -> int:
    """How many garments await tagging: one aggregate, no rows loaded."""
    return (
        await session.scalar(
            select(func.count())
            .select_from(Garment)
            .where(Garment.status == GarmentStatus.UNTAGGED)
        )
        or 0
    )


@router.get("/counts", response_model=ClosetCountsOut)
async def counts(
    session: AsyncSession = Depends(get_session),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, int]:
    """The two badge numbers: `flagged` is `/review`'s `tiles.flagged`,
    `untagged` is `/garments`' `counts.untagged`."""
    cards, _held, _rows, _state = await _deck(session, deps.today())
    return {"flagged": len(cards), "untagged": await untagged_count(session)}


@router.get("/review", response_model=ReviewOut)
async def review(
    session: AsyncSession = Depends(get_session),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, Any]:
    day = deps.today()
    cards, held, rows, state = await _deck(session, day)
    profile, turn, is_open = state["profile"], state["turn"], state["open"]
    photos = set((await session.scalars(select(GarmentImage.garment_id))).all())
    batch = await _setting(session, OPINION_BATCH_KEY) or {}
    if _stale_batch(batch, day):
        batch = {}
    opinions = batch.get("opinions") or {}
    # Read apart from the deck's garments: a listed piece with no category
    # must still be here to be marked sold.
    listed = (
        await session.scalars(
            select(Garment)
            .where(Garment.status == GarmentStatus.LISTED)
            .order_by(Garment.created_at, Garment.id)
        )
    ).all()
    rows = rows | {str(row.id): row for row in listed}

    dirty = await derived_dirty(session, rows.values())
    prices = await product_prices(session, [row.id for row in rows.values()])

    def out(garment_id: str) -> GarmentOut:
        row = rows[garment_id]
        return garment_out(
            row,
            dirty=row.id in dirty,
            has_image=row.id in photos,
            wears_12mo=state["wears"].get(garment_id, 0),
            last_worn=state["last"].get(garment_id),
            product_price=prices.get(row.id),
        )

    kept = state["kept"]
    members = [h for h in closet.turn_members(held, day) if h.id not in kept]
    banner = None
    if is_open and members:
        backs = Counter(closet.bring_back(h, day) for h in members)
        banner = {
            "turn": turn.name,
            "turn_on": turn.on.isoformat(),
            "season": CLOSING[turn.name],
            "count": len(members),
            "until": _month_name(backs.most_common(1)[0][0]),
        }
    due = closet.due_back(held, day)
    since = day - timedelta(days=WORN_WINDOW_DAYS)
    worn_30 = await session.scalar(
        select(func.count(func.distinct(Wear.garment_id))).where(
            Wear.worn_on > since, Wear.worn_on <= day
        )
    )
    left = sales.standing(GarmentOutcome.SOLD, GarmentOutcome.DONATED)
    gone = await session.scalar(
        select(func.count())
        .select_from(left)
        .where(left.c.decided_on >= date(day.year, 1, 1))
    )
    upcoming = closet.next_turn(day, profile["spring_turn"], profile["autumn_turn"])
    sizes = profile.get("sizes") or {}
    return {
        "day": day.isoformat(),
        "turn": {"name": turn.name, "on": turn.on.isoformat(), "open": is_open},
        "next_turn": closet.roughly(upcoming.on),
        "banner": banner,
        "tiles": {
            "active": sum(1 for h in held if h.status == "active"),
            "worn_30": scalar_count(worn_30),
            "flagged": len(cards),
            "gone_this_year": scalar_count(gone),
        },
        "deck": [
            {
                "garment": out(card.held.id),
                "flags": [{"kind": f.kind, "sentence": f.sentence} for f in card.flags],
                "opinion": opinions.get(card.held.id),
                "suggested": card.suggested,
                "back_on": card.back_on.isoformat(),
                # The garment's own size wins; the profile's size for
                # its category is the fallback.
                "size": rows[card.held.id].size or sizes.get(card.held.category or ""),
            }
            for card in cards
        ],
        "due_back": [out(h.id) for h in due],
        "listed": [out(str(row.id)) for row in listed],
        "sizes": sizes,
        "opinion_batch_on": batch.get("batch_on"),
    }


# --- writing ------------------------------------------------------------


async def _remember(
    session: AsyncSession,
    changes: Sequence[tuple[Garment, GarmentStatus, date | None]],
    decisions: list[GarmentDecision],
) -> str:
    """Store what an undo restores: each row's state now and the state
    the caller is about to give it. The caller then changes the rows."""
    token = uuid.uuid4().hex
    await _put(
        session,
        UNDO_KEY,
        {
            "token": token,
            "garments": [
                {
                    "id": str(row.id),
                    "status": row.status.value,
                    "back_on": _iso(row.back_on),
                    "after_status": status.value,
                    "after_back_on": _iso(back_on),
                }
                for row, status, back_on in changes
            ],
            "decisions": [str(d.id) for d in decisions],
        },
    )
    return token


async def _locked(session: AsyncSession, ids: list[uuid.UUID]) -> list[Garment]:
    """The rows, locked for this transaction and read again under the
    lock, so a status checked after this is the committed one."""
    if not ids:
        return []
    return list(
        (
            await session.scalars(
                select(Garment)
                .where(Garment.id.in_(ids))
                .order_by(Garment.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).all()
    )


def _decision(
    row: Garment, outcome: GarmentOutcome, day: date, back_on: date | None = None
) -> GarmentDecision:
    return GarmentDecision(
        id=uuid.uuid4(),
        garment_id=row.id,
        outcome=outcome,
        decided_on=day,
        back_on=back_on,
    )


async def _found(session: AsyncSession, garment_id: uuid.UUID) -> Garment:
    rows = await _locked(session, [garment_id])
    if not rows:
        raise HTTPException(status_code=404, detail="No such garment")
    return rows[0]


@router.post("/garments/{garment_id}/decision", response_model=DecisionOut)
async def decide(
    garment_id: uuid.UUID,
    body: DecisionIn,
    session: AsyncSession = Depends(get_session),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, Any]:
    """One of the four outcomes on an active garment."""
    day = deps.today()
    row = await _found(session, garment_id)
    if row.status != GarmentStatus.ACTIVE:
        raise HTTPException(
            status_code=409, detail="Only an active garment can be reviewed"
        )
    outcome, status = OUTCOMES[body.outcome]
    back_on = None
    if body.outcome == "pack":
        back_on = body.back_on.replace(day=1) if body.back_on else None
        if back_on is None:
            if row.category is None:
                # The season window is read from the category.
                raise HTTPException(status_code=422, detail=NO_CATEGORY)
            back_on = closet.bring_back(_held(row, 0, None), day)
        if back_on <= day:
            raise HTTPException(
                status_code=422, detail="Bring it back in a month still to come"
            )
    decision = _decision(row, outcome, day, back_on)
    after: tuple[GarmentStatus, date | None] = (
        (status, back_on) if status is not None else (row.status, row.back_on)
    )
    token = await _remember(session, [(row, after[0], after[1])], [decision])
    session.add(decision)
    row.status, row.back_on = after
    await session.commit()
    return {"undo": token, "id": str(row.id), "status": row.status.value}


@router.post("/garments/{garment_id}/sold", response_model=SoldOut)
async def mark_sold(
    garment_id: uuid.UUID,
    body: SoldIn | None = None,
    session: AsyncSession = Depends(get_session),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, Any]:
    """A listed garment sold: gone, dated, with its price when one is given."""
    row = await _found(session, garment_id)
    if row.status != GarmentStatus.LISTED:
        raise HTTPException(status_code=409, detail="Only a listed garment can be sold")
    decision = _decision(row, GarmentOutcome.SOLD, deps.today())
    price = body.sold_price if body else None
    decision.sold_price = price
    token = await _remember(session, [(row, GarmentStatus.GONE, None)], [decision])
    session.add(decision)
    row.status = GarmentStatus.GONE
    row.back_on = None
    await session.commit()
    return {
        "undo": token,
        "id": str(row.id),
        "status": row.status.value,
        "sold_price": _money(price),
    }


async def _current_sale(
    session: AsyncSession, garment_id: uuid.UUID
) -> GarmentDecision:
    sale = sales.standing(GarmentOutcome.SOLD)
    decision = await session.scalar(
        select(GarmentDecision)
        .join(sale, sale.c.id == GarmentDecision.id)
        .where(sale.c.garment_id == garment_id)
    )
    if decision is None:
        raise HTTPException(status_code=404, detail="No sale recorded")
    return decision


def _sale_out(sale: GarmentDecision) -> dict[str, Any]:
    return {"decided_on": sale.decided_on, "sold_price": _money(sale.sold_price)}


@router.get("/garments/{garment_id}/sale", response_model=SaleOut)
async def read_sale(
    garment_id: uuid.UUID, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    """The date and price of a sold garment's current sale."""
    return _sale_out(await _current_sale(session, garment_id))


@router.patch("/garments/{garment_id}/sale", response_model=SaleOut)
async def correct_sale(
    garment_id: uuid.UUID,
    body: SalePriceIn,
    session: AsyncSession = Depends(get_session),
) -> dict[str, Any]:
    """Change or clear the price of the current sale."""
    # Locked first, so the sale read next is the committed one.
    await _found(session, garment_id)
    sale = await _current_sale(session, garment_id)
    sale.sold_price = body.sold_price
    answer = _sale_out(sale)
    await session.commit()
    return answer


@router.post("/pack-all", response_model=MovedOut)
async def pack_all(
    session: AsyncSession = Depends(get_session),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The season turn's Pack all: every active garment out of season,
    packed until its window opens."""
    day = deps.today()
    profile = profile_out(await load_profile(session))
    held, rows, _, _ = await _load(session, day)
    turn = closet.current_turn(day, profile["spring_turn"], profile["autumn_turn"])
    kept = await _kept_since(session, turn.on)
    members = [h for h in closet.turn_members(held, day) if h.id not in kept]
    locked = await _locked(session, [rows[h.id].id for h in members])
    still = {str(r.id) for r in locked if r.status == GarmentStatus.ACTIVE}
    members = [h for h in members if h.id in still]
    if not members:
        return {"ids": [], "undo": None}
    changes = [
        (rows[h.id], GarmentStatus.PACKED, closet.bring_back(h, day)) for h in members
    ]
    decisions = [
        _decision(row, GarmentOutcome.PACKED, day, back_on)
        for row, _, back_on in changes
    ]
    token = await _remember(session, changes, decisions)
    for (row, status, back_on), decision in zip(changes, decisions, strict=True):
        session.add(decision)
        row.status, row.back_on = status, back_on
    await session.commit()
    return {"ids": [h.id for h in members], "undo": token}


@router.post("/unpack-all", response_model=MovedOut)
async def unpack_all(
    session: AsyncSession = Depends(get_session),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Packed garments whose month has come, back to active."""
    day = deps.today()
    held, rows, _, _ = await _load(session, day)
    due = closet.due_back(held, day)
    locked = await _locked(session, [rows[h.id].id for h in due])
    targets = [
        r
        for r in locked
        if r.status == GarmentStatus.PACKED
        and r.back_on is not None
        and r.back_on <= day
    ]
    if not targets:
        return {"ids": [], "undo": None}
    token = await _remember(
        session, [(row, GarmentStatus.ACTIVE, None) for row in targets], []
    )
    for row in targets:
        row.status = GarmentStatus.ACTIVE
        row.back_on = None
    await session.commit()
    ids = {str(row.id) for row in targets}
    return {"ids": [h.id for h in due if h.id in ids], "undo": token}


@router.post("/undo", response_model=UndoOut)
async def undo(
    body: UndoIn, session: AsyncSession = Depends(get_session)
) -> dict[str, Any]:
    """Put back what the write with this token changed, where nothing
    has changed it since."""
    saved_row = await session.scalar(
        select(ClosetSetting)
        .where(ClosetSetting.key == UNDO_KEY)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    saved = saved_row.value if saved_row else None
    if not saved or saved.get("token") != body.token:
        raise HTTPException(status_code=409, detail=NO_UNDO)
    entries = saved.get("garments") or []
    rows = {
        str(r.id): r
        for r in await _locked(session, [uuid.UUID(e["id"]) for e in entries])
    }
    restored: list[str] = []
    left: list[uuid.UUID] = []
    for entry in entries:
        row = rows.get(entry["id"])
        if row is None:
            continue
        if "after_status" in entry and (
            row.status.value != entry["after_status"]
            or _iso(row.back_on) != entry["after_back_on"]
        ):
            # Changed since: an undo now would overwrite that change.
            left.append(row.id)
            continue
        row.status = GarmentStatus(entry["status"])
        row.back_on = date.fromisoformat(entry["back_on"]) if entry["back_on"] else None
        restored.append(entry["id"])
    ids = [uuid.UUID(d) for d in saved.get("decisions") or []]
    if ids:
        await session.execute(
            delete(GarmentDecision).where(
                GarmentDecision.id.in_(ids),
                GarmentDecision.garment_id.not_in(left),
            )
        )
    await session.execute(
        delete(ClosetSetting).where(
            ClosetSetting.key == UNDO_KEY,
            ClosetSetting.value["token"].astext == body.token,
        )
    )
    await session.commit()
    return {"ids": restored, "skipped": len(left)}


@router.post("/review/dismiss", response_model=DismissOut)
async def dismiss(
    session: AsyncSession = Depends(get_session),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, Any]:
    """Close the current turn's banner (and its out-of-season flags)."""
    day = deps.today()
    profile = profile_out(await load_profile(session))
    turn = closet.current_turn(day, profile["spring_turn"], profile["autumn_turn"])
    await _put(session, DISMISSED_KEY, {"turn_on": turn.on.isoformat()})
    await session.commit()
    return {"turn_on": turn.on.isoformat()}


# --- the Sunday opinion -------------------------------------------------


async def ask(prompt: str, deps: ReviewDeps) -> tuple[dict | None, str | None]:
    """One model call, or why there was none. Never raises."""
    if deps.provider_factory is None:
        return None, "No model is configured"
    try:
        provider = deps.provider_factory()
        payload = await asyncio.wait_for(
            provider.complete_json(prompt, closet_opinion.SCHEMA),
            timeout=OPINION_BUDGET_S,
        )
    except LLMError as error:
        logger.warning("closet opinion model call failed: %s", error)
        return None, _failure_note(str(error))
    except TimeoutError:
        return None, "The model ran out of time"
    except Exception as error:  # a malformed answer must not stop the job
        logger.exception("closet opinion model call failed unexpectedly")
        return None, f"The model’s answer couldn’t be read ({type(error).__name__})"
    return payload, None


@router.post("/jobs/opinion", response_model=OpinionJobOut)
async def opinion_job(
    factory: async_sessionmaker[AsyncSession] = Depends(get_session_factory),
    deps: ReviewDeps = Depends(get_deps),
) -> dict[str, Any]:
    """The Sunday step: one model call over the flagged deck. Writes
    `opinion.last_run`."""
    # Three phases under the job lock, so no session is open across the model
    # call (#645): read the deck and build the prompt, ask, then write. (A
    # comment, not docstring text: the docstring is the OpenAPI description.)
    require_lock(deps.lock, detail="Opinions are already running")
    async with deps.lock:
        at = datetime.now(UTC).isoformat()
        try:
            day = deps.today()
            async with factory() as session:
                cards, held, _, state = await _deck(session, day)
            summary: dict[str, Any] = {"at": at, "ok": True, "flagged": len(cards)}
            batch: dict[str, Any] | None = None
            if not cards:
                summary.update(state="empty", opinions=0)
            else:
                active = [
                    (h.category or "", h.wears_12mo)
                    for h in held
                    if h.status == "active"
                ]
                prompt = closet_opinion.build_prompt(cards, state["profile"], active)
                payload, note = await ask(prompt, deps)
                kept = (
                    closet_opinion.validate(payload, cards)
                    if payload is not None
                    else {}
                )
                # The model may have nothing to add: a well-formed empty list
                # is an answer, and replaces last week's opinions.
                nothing_to_add = (
                    isinstance(payload, dict) and payload.get("opinions") == []
                )
                if (
                    payload is not None
                    and not kept
                    and not nothing_to_add
                    and note is None
                ):
                    note = "The model’s opinions did not hold up"
                if kept or nothing_to_add:
                    batch = closet_opinion.batch(kept, day)
                    summary.update(state="ok", opinions=len(kept))
                else:
                    # Nothing new is stored: the last batch stands, and the
                    # deck is the data's either way. `ok` stays true, with the
                    # note, as the plan job reports a fallback: the step ran
                    # and Review is whole, only without new opinions.
                    summary.update(state="skipped", opinions=0, note=note)
            async with factory() as session:
                if batch is not None:
                    await _put(session, OPINION_BATCH_KEY, batch)
                await _put(session, OPINION_STATUS_KEY, summary)
                await session.commit()
            logger.info("closet opinion: %s", summary)
            return summary
        except Exception as error:
            logger.exception("closet opinion job failed")
            async with factory() as session:
                await _put(
                    session,
                    OPINION_STATUS_KEY,
                    {
                        "at": at,
                        "state": "failed",
                        "ok": False,
                        "note": f"{type(error).__name__}: {error}"[:300],
                    },
                )
                await session.commit()
            raise
