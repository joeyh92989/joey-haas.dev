"""Request and response models for `POST /api/closet/fit-check` (#842).

The answer is shaped once for every story that fills it: #842 reads the link
and the photo (`state`, `product`, `piece`), the Fits block fills `fits` and
`weather`, and the overlap and gap blocks (#843) add their own keys. Nothing
here is renamed when a later story lands.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, StringConstraints

from closet.insights_schemas import TopStage
from closet.schemas import ProductColourOut, TileOut

URL_MAX = 2000
COLOUR_MAX = 200

Url = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=URL_MAX)
]
ColourId = Annotated[str, StringConstraints(min_length=1, max_length=COLOUR_MAX)]


class FitCheckIn(BaseModel):
    """`colour` is one of the product's colour `external_id`s."""

    url: Url
    colour: ColourId | None = None


class FitPieceOut(BaseModel):
    """The piece as tagged from the store's photo: the store's title and
    colour name over the model's reading."""

    name: str
    category: str
    subtype: str | None
    primary_color: str | None
    color_name: str | None
    primary_hex: str | None
    secondary_hex: str | None
    pattern: str | None
    material: str | None
    warmth: int | None
    formality: int | None
    graphic: bool | None
    seasons: list[int]


class FitWeatherOut(BaseModel):
    """The typed read the piece was judged in."""

    low: int
    high: int
    sentence: str


class FitPairOut(BaseModel):
    """How many closet pieces in `slot` go with it; `relaxed` names the pool
    steps lifted to get there."""

    slot: str
    count: int
    relaxed: list[str]


class FitOutfitOut(BaseModel):
    garments: list[TileOut]
    reason: str | None
    ranked_by: str


class FitOut(BaseModel):
    occasion: str
    pairs: list[FitPairOut]
    outfits: list[FitOutfitOut]


class FitKeyOut(BaseModel):
    """What makes two pieces alike: the cull's (category, colour, formality)."""

    category: str
    primary_color: str
    formality: int


class FitOwnedOut(BaseModel):
    """An owned piece that shares the transient piece's key."""

    id: str
    name: str
    primary_color: str | None
    color_name: str | None
    primary_hex: str | None
    image: str | None
    cutout_luma: float | None = None


class FitOverlapOut(BaseModel):
    """Pieces already owned that are alike (D2). `key` is null when the
    colour is unknown: nothing is guessed, `count` is 0 and `warn` false."""

    key: FitKeyOut | None
    count: int
    warn: bool
    pieces: list[FitOwnedOut]


class FitGapMatchOut(BaseModel):
    """One recurring Gap Finder row the piece would fill (or not)."""

    occasion: str
    band: str
    count: int
    fills: bool
    top_stage: TopStage | None


class FitGapOut(BaseModel):
    """The Gap Finder rows for the slot, in the bands the piece answers."""

    bands: list[str]
    fills: bool
    plans_read: int
    matches: list[FitGapMatchOut]


class FitCheckOut(BaseModel):
    """`read`: the product was read and its photo tagged. `refused`: the link
    gave no product (`message` says why). `no_photo`: the product was read but
    its photo was not (`message` says why); nothing is scored then. `photo` is
    the photo that was read, as a small `data:image/webp;base64,` URL (the CSP
    allows `data:` but not a store's host); null when none was read or it was
    over the byte cap."""

    state: Literal["read", "refused", "no_photo"]
    message: str | None
    url: str
    title: str | None
    brand: str | None
    currency: str | None
    colours: list[ProductColourOut]
    colour: str | None
    piece: FitPieceOut | None
    weather: FitWeatherOut | None
    fits: list[FitOut]
    overlap: FitOverlapOut | None
    gap: FitGapOut | None
    photo: str | None
