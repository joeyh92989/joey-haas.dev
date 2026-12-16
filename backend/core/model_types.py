"""Column helpers and enums that more than one module uses.

A leaf module: SQLAlchemy and the standard library only, so a model that
moves out of `models.py` can import it without a cycle.
"""

from __future__ import annotations

import enum

from sqlalchemy import DateTime, Enum, func
from sqlalchemy.orm import mapped_column


class PhysicalFormat(str, enum.Enum):
    """What a physical copy actually is.

    GAME_CARD is every full-game cartridge (Switch, Switch 2, N64). A Game-Key
    Card is a cartridge holding only a download key, and a code in a box is a
    printed code: neither holds the game, which is the whole reason this is
    recorded. NULL means unknown or not physical and is never defaulted.
    """

    GAME_CARD = "game_card"
    GAME_KEY_CARD = "game_key_card"
    CODE_IN_BOX = "code_in_box"
    DISC = "disc"


class FormatSource(str, enum.Enum):
    """How physical_format was decided; derived server-side, never accepted.

    The full set ships with migration 0003 so the physical catalogue (E7c)
    does not have to alter the type. E7b writes only CART_ID and MANUAL.
    """

    CART_ID = "cart_id"
    PHOTO = "photo"
    REGISTRY = "registry"
    STORE_TEXT = "store_text"
    STORE_POLICY = "store_policy"
    PLATFORM_POLICY = "platform_policy"
    MANUAL = "manual"


class ComicShelfFormat(str, enum.Enum):
    """How a comic run sits on the shelf (migration 0010)."""

    SINGLES = "singles"
    TRADES = "trades"
    OMNIBUS = "omnibus"


def _enum_column(
    enum_class: type[enum.Enum],
    name: str,
    nullable: bool = True,
    primary_key: bool = False,
):
    return mapped_column(
        Enum(enum_class, name=name, values_callable=lambda e: [m.value for m in e]),
        nullable=nullable,
        primary_key=primary_key,
    )


def _now_column():
    return mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


def _updated_column():
    return mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )
