"""Should I buy this? The fit-check route (#842, design 2026-12-10).

`POST /api/closet/fit-check {url, colour?}` reads a product link, fetches the
chosen colour's photo, tags it with the same one-photo call Match this makes
and builds a transient piece from it. Read-only: nothing is written.

The network and the model run first, with no transaction open (#645): the
provider is built, the transaction released, then `resolve`, `fetch_image`
and the tag call. Every outcome that is not the owner's mistake is a 200 with
a `state` (`refused`, `no_photo`); only a bad body, a colour the product does
not offer, and a missing model are errors.

Overlap (#843): the owned pieces alike to it (same category, colour and
formality), warned about from two. Gap (#843): the recurring Gap Finder rows
(`read_gaps`, every group) for the piece's slot in the bands it answers.

The store's colour name wins over the model's colour (D1), and a tag that
leaves warmth or formality null is never guessed at: it is `no_photo`.
"""

from __future__ import annotations

import asyncio
import base64
import dataclasses
import logging
from collections import Counter
from collections.abc import Callable
from datetime import date
from typing import Any, NamedTuple
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from closet import domain as closet
from closet import images as closet_images
from closet import tag as closet_tag
from closet.colors import colour_family
from closet.fitcheck_schemas import FitCheckIn, FitCheckOut
from closet.images import ClosetImageError, make_thumbnail
from closet.insights_routes import band_for, read_gaps
from closet.resolver import Colour, Product, resolve
from closet.today.base import TRANSIENT_ID
from closet.today.reading import _outfit_out, _transient, load_pieces
from closet.wardrobe.garment_out import _image_url
from closet.wardrobe.profile_rules import load_profile, profile_out
from core.auth import require_admin
from core.clocks import owner_today
from core.deps import make_get_session
from db import release_transaction
from intake.seed_image import ImageFetchError, fetch_image
from llm import Image, LLMError, LLMProvider
from models import Garment, GarmentFeedback, GarmentFeedbackKind, GarmentStatus
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)

NO_PHOTO = "Could not read the photo: "
# Fit-checks running at once, per router: each holds a store fetch, a decode
# and a model call, so a third is told to wait rather than queued.
MAX_IN_FLIGHT = 2
# A store's photo above this declared canvas is refused from its header.
REMOTE_MAX_PIXELS = 16_000_000
# One decode at a time in the process (a 16 MP decode is tens of MB).
_DECODE = asyncio.Semaphore(1)
FETCH_FAILED = "the store's photo could not be fetched"
# The answer carries the photo it read as a `data:` URL: the policy's `img-src`
# (report-only today) allows `data:` but not a store's host, so the page cannot
# load the store's own `image_url`. The tile is 56x70 / 72x90 CSS px at up to
# 3x DPR, so 240px is sharp; above the byte cap the answer sends no photo
# rather than a heavy one (about 32 KB as base64).
FIT_PHOTO_EDGE = 240
FIT_PHOTO_MAX_BYTES = 24_000
MAX_OCCASIONS = 3
# A typed read in the middle of each warmth band (closet.warmth_for), so the
# piece is judged in the weather it was made for.
BAND_MIDDLE = {1: 85, 2: 74, 3: 61, 4: 47, 5: 30}
# Owned pieces alike from which a buy is warned about (D2): lower than the
# cull's `closet.domain.DUPLICATE_MAX`, since this is a buying decision.
OVERLAP_WARN = 2
# A gap row is a pattern from this many plan days: one short day is not (D2).
GAP_RECURRING = 2
NO_OCCASION = "Its formality fits none of the usual occasions."


class Tagged(NamedTuple):
    """What reading a store photo gave: the attributes or why there are none,
    and the small `data:` photo whenever the decode itself succeeded."""

    attributes: dict[str, Any] | None
    why: str | None
    photo: str | None


def _reason(message: str | None) -> str:
    """The resolver's sentence without its intake tail ("; the link is kept")."""
    text = (message or "That link could not be read").split(";")[0]
    return text.strip()


def _host(url: str) -> str:
    """The host alone, for a log line: no path, query or credentials."""
    try:
        return urlsplit(url).hostname or "?"
    except ValueError:
        return "?"


async def _shrink(webp: bytes, image_url: str) -> bytes | None:
    """The small photo, or None: a failed shrink only costs the photo, never
    the read (the answer stays 'read' with `photo` null)."""
    try:
        return await asyncio.to_thread(closet_images.resize_webp, webp, FIT_PHOTO_EDGE)
    except Exception:
        logger.warning(
            "closet fit-check photo shrink failed (%s)",
            _host(image_url),
            exc_info=False,
        )
        return None


def _lower_first(text: str) -> str:
    """A sentence as a fragment after `NO_PHOTO`."""
    return text[:1].lower() + text[1:]


def pick_colour(product: Product, wanted: str | None) -> Colour | None:
    """The colour asked for (None when the product does not offer it), else
    the first colour with an image, else the first colour; None when the
    product lists no colour at all."""
    if wanted is not None:
        return next((c for c in product.colours if c.external_id == wanted), None)
    with_image = next((c for c in product.colours if c.image_url), None)
    return with_image or next(iter(product.colours), None)


def store_piece(attributes: dict[str, Any], title: str, colour: Colour) -> closet.Piece:
    """The transient piece: the model's reading under the store's title and
    colour name. The family comes from the store's name when it maps to one,
    else it stays the model's (nothing here can ask the owner)."""
    piece = _transient(attributes)
    return dataclasses.replace(
        piece,
        name=title,
        color_name=colour.name,
        primary_color=colour_family(colour.name) or piece.primary_color,
    )


def piece_out(piece: closet.Piece) -> dict[str, Any]:
    return {
        "name": piece.name,
        "category": piece.category,
        "subtype": piece.subtype,
        "primary_color": piece.primary_color,
        "color_name": piece.color_name,
        "primary_hex": piece.primary_hex,
        "secondary_hex": piece.secondary_hex,
        "pattern": piece.pattern,
        "material": piece.material,
        "warmth": piece.warmth,
        "formality": piece.formality,
        "graphic": piece.graphic,
        "seasons": list(piece.seasons),
    }


def occasions_for(week: list[str], piece: closet.Piece) -> list[str]:
    """The week's occasions, most frequent first (ties in week order), kept
    when the piece's formality fits; at most `MAX_OCCASIONS`."""
    ranked = sorted(Counter(week).items(), key=lambda item: -item[1])
    kept = [o for o, _ in ranked if closet.fits_occasion(piece, o)]
    return kept[:MAX_OCCASIONS]


def typed_read(piece: closet.Piece) -> closet.WeatherRead:
    """Dry, typed, in the middle of the piece's warmth band."""
    if piece.warmth is None:
        raise ValueError("a typed read needs the piece's warmth")
    temp = BAND_MIDDLE[piece.warmth]
    return closet.WeatherRead(
        low=temp, high=temp, wet=False, snow=False, forecast=False, typed=True
    )


def overlap_for(
    piece: closet.Piece,
    pieces: list[closet.Piece],
    rows: dict[str, Any],
    photos: set[str],
) -> dict[str, Any]:
    """The owned pieces alike to `piece` (same category, colour and
    formality, hamper ones included), most worn first. No colour, no guess."""
    key = closet.duplicate_key(piece.category, piece.primary_color, piece.formality)
    if key is None:
        return {"key": None, "count": 0, "warn": False, "pieces": []}
    alike = sorted(
        (
            p
            for p in pieces
            if closet.duplicate_key(p.category, p.primary_color, p.formality) == key
        ),
        key=lambda p: (
            -p.wears_30,
            -(p.last_worn or date.min).toordinal(),
            p.name.lower(),
            p.id,
        ),
    )
    return {
        "key": {"category": key[0], "primary_color": key[1], "formality": key[2]},
        "count": len(alike),
        "warn": len(alike) >= OVERLAP_WARN,
        "pieces": [
            {
                "id": p.id,
                "name": p.name,
                "primary_color": p.primary_color,
                "color_name": p.color_name,
                "primary_hex": p.primary_hex,
                "image": _image_url(rows[p.id], p.id in photos),
            }
            for p in alike
        ],
    }


# A gap row is keyed by its morning low, and a typical Denver day swings this
# many degrees from low to high. `top` (read from the high) and `bottom` (from
# the average) are judged on such a day; a `low == high` day would put a tee
# in 62+ only.
GAP_SWINGS = range(
    min(h - lo for lo, h in closet.NORMALS.values()),
    max(h - lo for lo, h in closet.NORMALS.values()) + 1,
)


def _band_lows() -> dict[str, int]:
    """Each Gap Finder band, in temperature order, with its warmest low: the
    low a piece is judged at when a gap row in that band says it is missing.
    Derived from `band_for`'s edges (`closet.domain.LAYER_RULES`), so it follows
    them."""
    edges = [below for below, _ in closet.LAYER_RULES]
    lows = [edges[0] - 1, *(edge - 1 for edge in edges[1:]), edges[-1]]
    return {band_for(low): low for low in lows}


BAND_LOWS = _band_lows()


def gap_bands(slot: str, warmth: int) -> list[str]:
    """The Gap Finder morning bands in which the picker asks for `slot` at
    `warmth`: for each morning low (-20 to 110) swept over a typical Denver
    daily swing (`GAP_SWINGS`, high = low + swing), a band counts when the slot
    is asked for (a core slot always; `outer` / `mid` when `closet.domain.layer_slots`
    names it) and its target warmth is `warmth`. `accessory` is never asked
    for, so a gap cannot name it: []. Sorted, so the order is stable."""
    if slot not in closet.SLOT_ORDER or slot == "accessory":
        return []
    found: set[str] = set()
    for low in range(-20, 111):
        for swing in GAP_SWINGS:
            read = closet.WeatherRead(
                low=low,
                high=low + swing,
                wet=False,
                snow=False,
                forecast=True,
                typed=True,
            )
            if slot in ("outer", "mid") and slot not in closet.layer_slots(read, False):
                continue
            if closet.targets(read, False)[slot] == warmth:
                found.add(band_for(low))
    return [band for band in BAND_LOWS if band in found]


def band_read(band: str) -> closet.WeatherRead:
    """A dry read at the band's warmest low, for the picker's season rule
    (shorts and linen are cut under `LINEN_MIN_LOW_F`)."""
    low = BAND_LOWS[band]
    return closet.WeatherRead(
        low=low, high=low, wet=False, snow=False, forecast=True, typed=True
    )


def gap_for(piece: closet.Piece, gaps: dict[str, Any]) -> dict[str, Any]:
    """The recurring gap rows `piece` answers: its slot, one of its bands,
    seen on at least `GAP_RECURRING` plan days. `fills` per row is
    `closet.domain.fits_occasion` for that row's own occasion (an override or a
    fourth weekly occasion is judged on its own) and the piece not clearly out
    of season in that row's band (shorts and linen in a cold band); the top
    level is any."""
    bands = gap_bands(piece.category, piece.warmth) if piece.warmth else []
    matches = [
        {
            "occasion": row["occasion"],
            "band": row["band"],
            "count": row["count"],
            "fills": closet.fits_occasion(piece, row["occasion"])
            and not closet.clearly_out_of_season(piece, band_read(row["band"])),
            "top_stage": row["top_stage"],
        }
        for row in gaps["rows"]
        if row["slot"] == piece.category
        and row["band"] in bands
        and row["count"] >= GAP_RECURRING
    ]
    matches.sort(key=lambda m: (-m["count"], m["occasion"], m["band"]))
    return {
        "bands": bands,
        "fills": any(m["fills"] for m in matches),
        "plans_read": gaps["plans_read"],
        "matches": matches,
    }


async def standing_never(session: AsyncSession) -> dict[str, set[str]]:
    """Active garment ids marked `never_for_occasion`, by occasion. Only the
    standing rows: a day's turn-down says nothing about whether it goes."""
    rows = await session.execute(
        select(GarmentFeedback.garment_id, GarmentFeedback.occasion)
        .join(Garment, Garment.id == GarmentFeedback.garment_id)
        .where(
            GarmentFeedback.kind == GarmentFeedbackKind.NEVER_FOR_OCCASION,
            Garment.status == GarmentStatus.ACTIVE,
        )
    )
    out: dict[str, set[str]] = {}
    for garment_id, occasion in rows:
        if occasion is not None:
            out.setdefault(occasion, set()).add(str(garment_id))
    return out


def fit_for(
    piece: closet.Piece,
    pieces: list[closet.Piece],
    occasion: str,
    day: date,
    read: closet.WeatherRead,
    never: set[str],
    rows: dict[str, Any],
    photos: set[str],
) -> dict[str, Any]:
    """One occasion: how many closet pieces pair per other core slot (the
    uncapped pool) and up to three outfits built around the piece."""
    request = closet.Request(
        day=day,
        occasion=occasion,
        repeat_top_days=0,
        extra=piece,
        excluded=frozenset(never),
    )
    pairs = []
    for slot in closet.CORE_SLOTS:
        if slot == piece.category:
            continue
        pool, steps = closet.slot_pool(pieces, slot, request, read, skip=TRANSIENT_ID)
        pairs.append({"slot": slot, "count": len(pool), "relaxed": list(steps)})
    outfits: list[dict[str, Any]] = []
    if all(pair["count"] for pair in pairs):
        found = closet.candidates(pieces, request, read)
        for outfit in closet.template(found, set()):
            if not set(closet.CORE_SLOTS) <= {slot for slot, _ in outfit.pieces}:
                continue
            shaped = _outfit_out(outfit, day, False, photos, rows)
            shaped["reason"] = f"Built around the {piece.name}."
            outfits.append(shaped)
    return {"occasion": occasion, "pairs": pairs, "outfits": outfits}


def create_closet_fitcheck_router(
    factory: async_sessionmaker[AsyncSession],
    provider_factory: Callable[[], LLMProvider] | None = None,
    today: Callable[[], date] = owner_today,
) -> APIRouter:
    """`provider_factory` builds the model per call (a missing key raises at
    build, answered 503). `today` is the owner's day; tests pass their own."""
    router = APIRouter(
        prefix="/api/closet",
        tags=["closet"],
        dependencies=[Depends(require_admin)],
    )

    get_session = make_get_session(factory)

    async def tag(provider: LLMProvider, image_url: str) -> Tagged:
        """The photo's attributes, or why there are none (the owner's words),
        with the small photo once the image has decoded."""
        try:
            data = await fetch_image(image_url)
            async with _DECODE:
                thumbnail = await asyncio.to_thread(
                    make_thumbnail, data, REMOTE_MAX_PIXELS
                )
                small = await _shrink(thumbnail.webp, image_url)
        except ImageFetchError as error:
            # The guard's text may carry a status or content type: the owner
            # gets a fixed sentence, the log the host and the original text.
            logger.warning(
                "closet fit-check photo fetch failed (%s): %s",
                _host(image_url),
                error,
            )
            return Tagged(None, FETCH_FAILED, None)
        except ClosetImageError:
            return Tagged(None, "the store's photo could not be read", None)
        if small is None:
            photo: str | None = None
        elif len(small) <= FIT_PHOTO_MAX_BYTES:
            photo = "data:image/webp;base64," + base64.b64encode(small).decode("ascii")
        else:
            photo = None
            logger.info(
                "closet fit-check photo not sent: %d bytes over %d (%s)",
                len(small),
                FIT_PHOTO_MAX_BYTES,
                _host(image_url),
            )
        try:
            payload = await provider.complete_json(
                closet_tag.build_prompt(1),
                closet_tag.TAG_SCHEMA,
                images=[Image("image/webp", thumbnail.webp)],
            )
            attributes = closet_tag.validate(payload, 1)[0].attributes
        except LLMError as error:
            logger.warning("closet fit-check tag failed: %s", error)
            return Tagged(None, _lower_first(_failure_note(str(error))), photo)
        except closet_tag.TagBatchError:
            return Tagged(None, "the model couldn’t tell what the photo shows", photo)
        if attributes.get("warmth") is None or attributes.get("formality") is None:
            return Tagged(
                None, "the model couldn’t judge its warmth or formality", photo
            )
        return Tagged(attributes, None, photo)

    running = 0

    @router.post("/fit-check", response_model=FitCheckOut)
    async def fit_check(
        body: FitCheckIn, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """Does this go with what I own? Reads the link, tags its photo and
        answers the piece. Nothing is written."""
        nonlocal running
        if provider_factory is None:
            raise HTTPException(status_code=503, detail="No model is configured")
        try:
            provider = provider_factory()
        except LLMError as error:
            raise HTTPException(
                status_code=503, detail=_failure_note(str(error))
            ) from error
        if running >= MAX_IN_FLIGHT:
            raise HTTPException(
                status_code=429,
                detail="A fit check is already running; try again in a moment",
            )
        running += 1
        try:
            return await check(body, session, provider)
        finally:
            running -= 1

    async def check(
        body: FitCheckIn, session: AsyncSession, provider: LLMProvider
    ) -> dict[str, Any]:
        # Nothing is read yet; releasing anyway keeps a later read above this
        # line from being held through the network (#645).
        await release_transaction(session)
        resolution = await resolve(body.url)
        product = resolution.product
        answer: dict[str, Any] = {
            "state": "refused",
            "message": None,
            "url": resolution.url,
            "title": None,
            "brand": None,
            "currency": None,
            "colours": [],
            "colour": None,
            "piece": None,
            "weather": None,
            "fits": [],
            "overlap": None,
            "gap": None,
            "photo": None,
        }
        if product is None:
            return {**answer, "message": _reason(resolution.message)}
        chosen = pick_colour(product, body.colour)
        if body.colour is not None and chosen is None:
            raise HTTPException(
                status_code=422, detail="That color is not one this link offers"
            )
        answer.update(
            title=product.title,
            brand=product.brand,
            currency=product.currency,
            colours=[colour.as_json() for colour in product.colours],
            colour=chosen.external_id if chosen else None,
        )
        if chosen is None or not chosen.image_url:
            why = (
                "this link lists no color"
                if chosen is None
                else "this color has no picture"
            )
            return {**answer, "state": "no_photo", "message": f"{NO_PHOTO}{why}"}
        attributes, why, photo = await tag(provider, chosen.image_url)
        answer["photo"] = photo
        if attributes is None:
            return {**answer, "state": "no_photo", "message": f"{NO_PHOTO}{why}"}
        piece = store_piece(attributes, product.title, chosen)
        day = today()
        profile = profile_out(await load_profile(session))
        read = typed_read(piece)
        occasions = occasions_for(profile["weekly_occasions"], piece)
        found_pieces, rows, photos = await load_pieces(session, day)
        never = await standing_never(session)
        # Does it go with what I own: the hamper is today's noise, not a verdict.
        pieces = [dataclasses.replace(p, in_hamper=False) for p in found_pieces]
        fits = [
            fit_for(piece, pieces, o, day, read, never.get(o, set()), rows, photos)
            for o in occasions
        ]
        # The paid tag call already happened: a broken Gap Finder must not
        # throw the rest of the answer away.
        try:
            gaps: dict[str, Any] | None = await read_gaps(
                session, day, limit=None, profile=profile
            )
        except Exception as error:
            logger.warning("closet fit-check gap read failed: %s", error)
            # A failed statement aborts the transaction; nothing was written,
            # so roll back rather than let the commit below raise.
            await session.rollback()
            gaps = None
        await session.commit()
        return {
            **answer,
            "state": "read",
            "message": None if fits else NO_OCCASION,
            "piece": piece_out(piece),
            "weather": {
                "low": read.low,
                "high": read.high,
                "sentence": closet.read_sentence(read, False),
            },
            "fits": fits,
            "overlap": overlap_for(piece, found_pieces, rows, photos),
            "gap": gap_for(piece, gaps) if gaps is not None else None,
        }

    return router
