"""Item write rules and source-record helpers shared by the item and comic routes."""

from __future__ import annotations

from datetime import date

from fastapi import HTTPException

from comics.domain import (
    HELD_FIELDS,
    ISSUE_SNAPSHOT_KEYS,
    RangeError,
    apply_comic_fields,
)
from formats import CopyFieldError, apply_copy_fields
from models import Item, ItemType
from sources.base import SourceError, SourceNotConfigured, SourceRateLimited
from sources.igdb import PLATFORM_NAMES
from tags import game_tags


def _http_error_for(error: SourceError) -> HTTPException:
    """Maps a source failure onto the status code that actually describes it.

    503 rather than 500 for an unconfigured source: nothing is broken, the
    feature was never enabled on this deploy, and the detail names the variable
    to set.
    """
    if isinstance(error, SourceNotConfigured):
        return HTTPException(status_code=503, detail=str(error))
    if isinstance(error, SourceRateLimited):
        return HTTPException(status_code=429, detail=str(error))
    return HTTPException(status_code=502, detail=str(error))


def _is_comic(changes: dict, row: Item | None) -> bool:
    item_type = changes.get("type") or (row.type if row is not None else None)
    return item_type == ItemType.COMIC


def _check_disc_format(changes: dict, row: Item | None) -> dict:
    """A disc format is a movie's alone (intake spec D1); RangeError otherwise.

    Only a value is refused: a non-movie may send an explicit null, as a game's
    form may send empty comic fields.
    """
    if changes.get("disc_format") is None:
        return changes
    item_type = changes.get("type") or (row.type if row is not None else None)
    if item_type != ItemType.MOVIE:
        raise RangeError("Disc format is for movies only.")
    return changes


def _write_fields(
    changes: dict, row: Item | None, held: list[dict] | None = None
) -> dict:
    """The comic rules, the disc rule, then the copy rules; CopyFieldError or
    RangeError. `held` is the owned volumes' `held_ranges`, which a skip may
    not cover."""
    current = None if row is None else {key: getattr(row, key) for key in HELD_FIELDS}
    checked = _check_disc_format(
        apply_comic_fields(changes, _is_comic(changes, row), current, held), row
    )
    return apply_copy_fields(checked, row)


def _copy_fields(
    changes: dict, row: Item | None, held: list[dict] | None = None
) -> dict:
    """Runs the write rules, answering a refusal as a 422 in words."""
    try:
        return _write_fields(changes, row, held)
    except (CopyFieldError, RangeError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


# The snapshot keys a source's release date arrives under.
RELEASE_DATE_KEYS = ("first_release_date", "release_date")


def _release_date(snapshot: dict) -> date | None:
    for key in RELEASE_DATE_KEYS:
        value = snapshot.get(key)
        if isinstance(value, str):
            try:
                return date.fromisoformat(value[:10])
            except ValueError:
                continue
    return None


def _apply_detail(item: Item, detail) -> None:
    """Copies a fetched source record onto an item, leaving the title alone.

    The title is the owner's: the picker prefills it and it stays editable, so
    overwriting it here would be data loss rather than enrichment.

    The release date is overwritten when the source has one: for a linked item
    the source is its truth, because announced dates move. Nothing the owner
    records about their copy is touched here.
    """
    item.year = detail.year if detail.year is not None else item.year
    item.creator = detail.creator
    item.cover_url = detail.cover_url
    if (detail.source_metadata or {}).get("description") != (
        item.source_metadata or {}
    ).get("description"):
        item.tag_attempts = 0  # new words to read: the tag job may try again
    kept = {
        key: value
        for key, value in (item.source_metadata or {}).items()
        if item.type == ItemType.COMIC and key in ISSUE_SNAPSHOT_KEYS
    }
    item.source_metadata = (
        {**(detail.source_metadata or {}), **kept} if kept else detail.source_metadata
    )
    released = _release_date(detail.source_metadata or {})
    if released is not None:
        item.release_date = released
    _retag_game(item)


def _retag_game(item: Item) -> None:
    """Works a game's tags out from its snapshot, unless the owner saved
    them. Comics are tagged by their own job (comics_routes), never here."""
    if item.type == ItemType.GAME and not item.tags_edited:
        item.tags = game_tags(item.source_metadata)


def _backfill_platform(item: Item) -> None:
    """Fills an empty platform when the snapshot names exactly one.

    A game released on several platforms says nothing about which one this
    copy is for, so it is left for the owner; so is a platform the site has no
    name for.
    """
    if item.platform_id is not None:
        return
    platforms = (item.source_metadata or {}).get("platform_ids") or []
    if len(platforms) == 1 and platforms[0] in PLATFORM_NAMES:
        item.platform_id = platforms[0]
        item.platform = PLATFORM_NAMES[platforms[0]]
