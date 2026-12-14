"""Should I buy this? The fit-check route (#842, design 2026-12-10).

`POST /api/closet/fit-check {url, colour?}` reads a product link, fetches the
chosen colour's photo, tags it with the same one-photo call Match this makes
and builds a transient piece from it. Read-only: nothing is written.

The network and the model run first, with no transaction open (#645): the
provider is built, the transaction released, then `resolve`, `fetch_image`
and the tag call. Every outcome that is not the owner's mistake is a 200 with
a `state` (`refused`, `no_photo`); only a bad body, a colour the product does
not offer, and a missing model are errors.

The store's colour name wins over the model's colour (D1), and a tag that
leaves warmth or formality null is never guessed at: it is `no_photo`.
"""

from __future__ import annotations

import asyncio
import dataclasses
import logging
from collections.abc import AsyncIterator, Callable
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import closet
import closet_tag
from closet_colors import colour_family
from closet_fitcheck_schemas import FitCheckIn, FitCheckOut
from closet_images import ClosetImageError, make_thumbnail
from closet_resolver import Colour, Product, resolve
from closet_routes import owner_today
from closet_today_routes import _transient
from db import release_transaction
from intake.seed_image import ImageFetchError, fetch_image
from items import require_admin
from llm import Image, LLMError, LLMProvider
from recommendations_routes import _failure_note

logger = logging.getLogger(__name__)

NO_PHOTO = "Could not read the photo: "


def _reason(message: str | None) -> str:
    """The resolver's sentence without its intake tail ("; the link is kept")."""
    text = (message or "That link could not be read").split(";")[0]
    return text.strip()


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

    async def get_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    async def tag(
        provider: LLMProvider, image_url: str
    ) -> tuple[dict[str, Any] | None, str | None]:
        """The photo's attributes, or why there are none (the owner's words)."""
        try:
            data = await fetch_image(image_url)
            thumbnail = await asyncio.to_thread(make_thumbnail, data)
        except (ImageFetchError, ClosetImageError) as error:
            return None, str(error)
        try:
            payload = await provider.complete_json(
                closet_tag.build_prompt(1),
                closet_tag.TAG_SCHEMA,
                images=[Image("image/webp", thumbnail.webp)],
            )
            attributes = closet_tag.validate(payload, 1)[0].attributes
        except LLMError as error:
            logger.warning("closet fit-check tag failed: %s", error)
            return None, _failure_note(str(error))
        except closet_tag.TagBatchError:
            return None, "the model couldn’t tell what the photo shows"
        if attributes.get("warmth") is None or attributes.get("formality") is None:
            return None, "the model couldn’t judge its warmth or formality"
        return attributes, None

    @router.post("/fit-check", response_model=FitCheckOut)
    async def fit_check(
        body: FitCheckIn, session: AsyncSession = Depends(get_session)
    ) -> dict[str, Any]:
        """Does this go with what I own? Reads the link, tags its photo and
        answers the piece. Nothing is written."""
        if provider_factory is None:
            raise HTTPException(status_code=503, detail="No model is configured")
        try:
            provider = provider_factory()
        except LLMError as error:
            raise HTTPException(
                status_code=503, detail=_failure_note(str(error))
            ) from error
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
        }
        if product is None:
            return {**answer, "message": _reason(resolution.message)}
        chosen = pick_colour(product, body.colour)
        if body.colour is not None and chosen is None:
            raise HTTPException(
                status_code=422, detail="That colour is not one this link offers"
            )
        answer.update(
            title=product.title,
            brand=product.brand,
            currency=product.currency,
            colours=[colour.as_json() for colour in product.colours],
            colour=chosen.external_id if chosen else None,
        )
        if chosen is None or not chosen.image_url:
            return {
                **answer,
                "state": "no_photo",
                "message": f"{NO_PHOTO}this colour has no picture",
            }
        attributes, why = await tag(provider, chosen.image_url)
        if attributes is None:
            return {**answer, "state": "no_photo", "message": f"{NO_PHOTO}{why}"}
        piece = store_piece(attributes, product.title, chosen)
        return {**answer, "state": "read", "piece": piece_out(piece)}

    return router
