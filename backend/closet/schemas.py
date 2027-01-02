"""Response bodies of the closet admin routes (`closet/wardrobe/`,
`closet/today/`, `closet/review_routes.py`).

Each model describes the JSON its route already answers with, key for key.
Where today's body leaves a key out (rather than sending null) the model is
a TypedDict with that key `NotRequired`, so the key stays absent. Open-ended
content (the stored run summaries, a model's tag attributes) stays
`dict[str, Any]`. Request bodies and the routes' own helpers stay beside the
routes.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal, NotRequired, TypedDict

from pydantic import BaseModel, ConfigDict, Field

from models import (
    GarmentCategory,
    GarmentColorSource,
    GarmentFeedbackKind,
    GarmentStatus,
    GarmentTagSource,
)

# --- garments and the profile (closet.wardrobe) -------------------------------


CutoutState = Literal["none", "ready", "rejected", "off"]


class GarmentOut(BaseModel):
    id: uuid.UUID
    name: str | None
    category: GarmentCategory | None
    subtype: str | None
    brand: str | None
    primary_color: str | None
    primary_hex: str | None
    secondary_color: str | None
    secondary_hex: str | None
    color_name: str | None
    color_source: GarmentColorSource | None
    size: str | None
    pattern: str | None
    material: str | None
    warmth: int | None
    formality: int | None
    graphic: bool | None
    seasons: list[int]
    notes: str | None
    acquired_on: date | None
    status: GarmentStatus
    back_on: date | None
    tag_source: GarmentTagSource | None
    tag_attempts: int
    created_at: datetime
    updated_at: datetime
    # The photo's URL, versioned by updated_at so a changed garment is
    # fetched again; null for a garment without one.
    image: str | None
    # The stored cutout's state (#850); `none` for a garment without a photo.
    # Review, intake and match payloads build the body without reading it, so
    # they stay `none` (and a plain image URL) whatever is stored.
    cutout_state: CutoutState = "none"
    # Mean luma (0..1) of the ready cutout's opaque pixels (#1253); null for a
    # non-ready cutout or one not measured yet.
    cutout_luma: float | None = None
    wears_12mo: int
    last_worn: date | None
    # Laundry (#830): read-only here; only the hamper and laundry routes set them.
    in_hamper_since: datetime | None
    last_washed_on: date | None
    # In the wash: put there by hand (`in_hamper_since`) or derived from the
    # wears and the profile's `wears_before_wash` (#832). Read-only.
    in_hamper: bool
    # Wears since the last wash, for a piece whose category has a
    # `wears_before_wash` (#832); null otherwise. Read-only.
    wears_since_wash: int | None
    # Price (#838), JSON strings like "12.50". `paid` is what the owner paid;
    # `product_price` is the linked product's price. The effective price is
    # `paid`, else `product_price`. Admin-only: no public payload carries them.
    paid: Decimal | None
    product_price: Decimal | None


class GarmentCountsOut(BaseModel):
    """`total` and one count per `GarmentStatus`."""

    total: int
    untagged: int
    active: int
    packed: int
    listed: int
    gone: int
    # Active and packed pieces in the hamper (#830).
    in_hamper: int


class LaundryOut(BaseModel):
    """The pieces laundry day cleared and the day it stamped."""

    ids: list[uuid.UUID]
    washed_on: date
    # What `POST /laundry/undo` must send back; a newer run makes it stale.
    # Null when the hamper was empty: nothing to undo.
    token: str | None


class LaundryUndoIn(BaseModel):
    ids: list[uuid.UUID]
    token: str


class LaundryUndoOut(BaseModel):
    restored: list[uuid.UUID]
    skipped: int


class TemperatureFlagOut(BaseModel):
    """A piece turned down as too cold or too warm in the last 60 days (#551):
    the Closet page's "Check warmth" suggestion. Never edits a tag."""

    garment_id: uuid.UUID
    too_cold: int
    too_warm: int
    last_day: date


class GarmentListOut(BaseModel):
    """`GET /garments`."""

    garments: list[GarmentOut]
    counts: GarmentCountsOut
    temperature_flags: list[TemperatureFlagOut] = []


class FeedbackOut(BaseModel):
    """One piece turned down (`garment_feedback`, #551)."""

    id: uuid.UUID
    garment_id: uuid.UUID
    kind: GarmentFeedbackKind
    occasion: str | None
    day: date | None
    created_at: datetime


class FeedbackRowOut(FeedbackOut):
    """A `GET /feedback` row: the feedback plus the piece it is about, so the
    never-rules panel can list it without a second read (#552)."""

    name: str
    slot: str | None
    primary_color: str | None
    primary_hex: str | None


class FeedbackListOut(BaseModel):
    """`GET /feedback`: the rows in force for a day."""

    day: date
    feedback: list[FeedbackRowOut]


class ProductSizeOut(BaseModel):
    size: str | None
    variant_id: str | None
    available: bool | None


# The old module name in this docstring is kept on purpose: it is OpenAPI text.
class ProductColourOut(BaseModel):
    """One colour a linked product comes in (`closet_resolver.Colour`)."""

    external_id: str
    title: str
    color_name: str | None
    image_url: str | None
    price: str | None
    sizes: list[ProductSizeOut]


class AttachedProductOut(BaseModel):
    """The product row a garment already has."""

    url: str | None
    title: str | None
    source: str | None


class ProductPreviewOut(BaseModel):
    """`POST /garments/{id}/product`: what a link offers, nothing written.
    `state` is `read`, or `refused` with `message` saying why."""

    state: Literal["read", "refused"]
    message: str | None
    url: str
    title: str | None
    brand: str | None
    currency: str | None
    candidates: list[ProductColourOut]
    attached: AttachedProductOut | None
    has_photo: bool


class ProductAttachOut(BaseModel):
    """`PATCH /garments/{id}/product`: the garment as it now is, what became
    of its photo (`added`, `kept`, `none`, `failed`) and the product row."""

    garment: GarmentOut
    photo: Literal["added", "kept", "none", "failed"]
    photo_error: str | None
    # Fields the owner's own values were kept for: colour, size.
    kept: list[str]
    product: AttachedProductOut


class UploadOut(BaseModel):
    """`POST /garments/photos`."""

    added: int
    garments: list[GarmentOut]


# The old module name in this docstring is kept on purpose: it is OpenAPI text.
class ProfileOut(BaseModel):
    """`GET` and `PATCH /profile` (`closet_routes.profile_out`)."""

    sizes: dict[str, str]
    coloring: dict[str, str]
    build_fit: str | None
    style_words: list[str]
    dislikes: list[str]
    weekly_occasions: list[str]
    weekly_bike: list[bool]
    spring_turn: str
    autumn_turn: str
    repeat_top_days: int
    repeat_outfit_weeks: int
    tag_budget: int
    plan_budget: int
    plan_day: int
    wears_before_wash: dict[str, int]
    rank_images: bool
    occasions: list[str]


class JobStatusOut(BaseModel):
    """`GET /status`. The keys carry dots, so the fields are aliased
    (FastAPI serialises by alias). Each value is the job's stored run
    summary (open JSONB), or null while it has not run."""

    tag_last_run: dict[str, Any] | None = Field(alias="tag.last_run")
    plan_last_run: dict[str, Any] | None = Field(alias="plan.last_run")
    opinion_last_run: dict[str, Any] | None = Field(alias="opinion.last_run")
    weather_last_run: dict[str, Any] | None = Field(alias="weather.last_run")
    week_last_run: dict[str, Any] | None = Field(alias="week.last_run")
    cutout_last_run: dict[str, Any] | None = Field(alias="cutout.last_run")


class CutoutPendingItem(BaseModel):
    """One garment waiting for a cutout: `photo` is the stored photo's md5."""

    garment_id: uuid.UUID
    photo: str
    width: int
    height: int
    category: GarmentCategory | None = None


class CutoutSummary(BaseModel):
    """`POST /jobs/cutouts/summary`: the runner's run summary, stored whole as
    `cutout.last_run`. Open: the script owns its counters."""

    model_config = ConfigDict(extra="allow")

    at: str | None = None
    ok: bool | None = None


class CutoutPendingOut(BaseModel):
    """`GET /jobs/cutouts/pending`."""

    garments: list[CutoutPendingItem]
    remaining: int


class TagNowOut(BaseModel):
    """`POST /tag`."""

    tagged: int
    calls: int
    note: str | None
    remaining: int
    retag_remaining: int


class TagJobOut(BaseModel):
    """`POST /jobs/tag`: the summary it also stores as `tag.last_run`."""

    at: str
    state: str
    ok: bool
    tagged: int
    calls: int
    remaining: int
    filled: int
    fill_remaining: int
    retagged: int
    retag_remaining: int
    note: str | None


# --- Today (closet.today) ---------------------------------------------


class TileOut(BaseModel):
    """One piece of an outfit, or one swap candidate."""

    slot: str
    id: str
    name: str
    primary_color: str | None
    color_name: str | None
    primary_hex: str | None
    secondary_hex: str | None
    image: str | None
    cutout_luma: float | None = None
    qualifier: str
    transient: bool


class WornGarmentOut(BaseModel):
    slot: str
    id: str


class WornOut(BaseModel):
    """What was worn today (`worn_today`)."""

    id: str
    occasion: str
    bike: bool
    source: str
    garments: list[WornGarmentOut]


class HistoryDayOut(BaseModel):
    """One worn day in `GET /history`: `WornOut`'s shape plus the day and
    whether Wore this and Undo still accept it (#834)."""

    day: date
    occasion: str
    bike: bool
    source: str
    garments: list[WornGarmentOut]
    editable: bool


class HistoryOut(BaseModel):
    days: list[HistoryDayOut]
    total: int
    limit: int
    offset: int


class DefaultsOut(BaseModel):
    occasion: str
    bike: bool


class TodayOut(BaseModel):
    """`GET /today`, `POST /plan` and `POST /match`."""

    # The day's plan is the stored body (open JSONB, `make_plan`'s shape, plus
    # `match` on Match this's answer). A stored plan that no longer reads is
    # tolerated and planned again, so it cannot be a strict model.
    plan: dict[str, Any] | None
    # The stored row's queue (#558): none, waiting, running or failed, and why.
    queue_state: str | None
    queue_note: str | None
    planned_just_now: bool
    worn: WornOut | None
    defaults: DefaultsOut
    occasions: list[str]


class CandidatesOut(BaseModel):
    """`GET /candidates`."""

    slot: str
    candidates: list[TileOut]


class WoreOut(BaseModel):
    """`POST /wore`. `moved` is the later days a past-day wear planned again
    (`[]` for today)."""

    worn: WornOut | None
    moved: list[date]


class PlanRunOut(BaseModel):
    occasion: str
    ranked_by: str | None
    note: str | None


class QueueRunOut(BaseModel):
    """`POST /plans/queue/run`, and `queue` in `plan.last_run`."""

    ranked: int
    struck: int
    failed: int
    waiting: int


class QueueRunTargetOut(QueueRunOut):
    """`POST /plans/queue/run` (#563): the drain's counts and the later days
    the follow-on check moved after the target was ranked (empty without a
    body). `NightlyQueueOut` stays as it was."""

    moved: list[date]


class NightlyQueueOut(QueueRunOut):
    """The nightly step's `queue`: why the drain did not run, when it did not."""

    skipped: str | None


class WeekJobOut(BaseModel):
    """`POST /jobs/week`: the summary it also stores as `week.last_run`
    (#560). `acted` is false on a night that is not the one before the
    planning day; `model` is the model that answered the week call;
    `call_failed` is true when the call raised or its answer was unreadable."""

    ran_at: str
    acted: bool
    days_full: int
    days_rules: int
    model: str | None
    call_failed: bool = False
    # #561: days re-planned for a weather change, pinned days that carry a
    # weather note after tonight's run. Absent from a run stored before it.
    replanned: int = 0
    # Days whose weather moved past the threshold tonight, whether or not the
    # re-plan held up.
    moved: int = 0
    pinned_notes: int = 0
    note: str | None


class PlanJobOut(BaseModel):
    """`POST /jobs/plan`: the summary it also stores as `plan.last_run`."""

    at: str
    state: str
    ok: bool
    day: str
    occasion: str
    bike: bool
    ranked_by: str | None
    note: str | None
    plans: list[PlanRunOut]
    queue: NightlyQueueOut


# --- Review (closet.review_routes) -------------------------------------------


class TurnOut(BaseModel):
    name: str
    on: str
    open: bool


class BannerOut(BaseModel):
    turn: str
    turn_on: str
    season: str
    count: int
    until: str


class TilesOut(BaseModel):
    active: int
    worn_30: int
    flagged: int
    gone_this_year: int


class FlagOut(BaseModel):
    kind: str
    sentence: str


class CardOut(BaseModel):
    garment: GarmentOut
    flags: list[FlagOut]
    opinion: str | None
    suggested: str
    back_on: str
    size: str | None


class ClosetCountsOut(BaseModel):
    """`GET /counts`."""

    flagged: int
    untagged: int


class ReviewOut(BaseModel):
    """`GET /review`."""

    day: str
    turn: TurnOut
    next_turn: str
    banner: BannerOut | None
    tiles: TilesOut
    deck: list[CardOut]
    due_back: list[GarmentOut]
    listed: list[GarmentOut]
    opinion_batch_on: str | None
    sizes: dict[str, str]


class DecisionOut(BaseModel):
    """`POST /garments/{id}/decision`."""

    undo: str
    id: str
    status: str


class SoldOut(DecisionOut):
    """`POST /garments/{id}/sold`: the price repeated, "12.50" or null, so the
    page can tell that it was saved."""

    sold_price: str | None


class SaleOut(BaseModel):
    """`GET` and `PATCH /garments/{id}/sale`: the current sale, its price as
    `SoldOut` carries it."""

    decided_on: date
    sold_price: str | None


class MovedOut(BaseModel):
    """`POST /pack-all` and `/unpack-all`; `undo` is null when nothing moved."""

    ids: list[str]
    undo: str | None


class UndoOut(BaseModel):
    """`POST /undo`."""

    ids: list[str]
    skipped: int


class DismissOut(BaseModel):
    """`POST /review/dismiss`."""

    turn_on: str


class OpinionJobOut(TypedDict):
    """`POST /jobs/opinion`: the summary it also stores as `opinion.last_run`.
    `note` is there only on a run that stored nothing new."""

    at: str
    ok: bool
    flagged: int
    state: str
    opinions: int
    note: NotRequired[str | None]
