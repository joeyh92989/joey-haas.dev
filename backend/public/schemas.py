"""The public output models and the allowlists that feed them.

One module so every route module and the shaping helpers name the same classes.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime

from pydantic import BaseModel

from models import (
    Completeness,
    ItemStatus,
    ItemType,
    MovieDiscFormat,
    PhysicalFormat,
)
from public.comics import (
    PublicComicDetail,
    PublicTag,
)
from public.lists import (
    PublicItemList,
)

# Lifted out of the source_metadata snapshot rather than publishing the
# snapshot itself: its shape varies per source and may carry fields nobody
# reviewed for publication. The detail page adds two more; `similar_games` is
# read by the similarity helper and never serialized.
# `time_to_beat` is read on the list only to derive time_to_beat_hours; the
# object itself is published on the detail page alone.
PUBLIC_METADATA_FIELDS = ("genres", "community_score", "platforms", "time_to_beat")
PUBLIC_DETAIL_METADATA_FIELDS = (
    *PUBLIC_METADATA_FIELDS,
    "description",
    "community_votes",
    "themes",
)

# The item page's "More from this shelf" strip, and the one source whose
# snapshot carries similar_games links.
SIMILAR_LIMIT = 8
SIMILAR_SOURCE = "igdb"
SIMILAR_MIN_SHARED_GENRES = 2


class PublicItemOut(BaseModel):
    """An item as the public site may see it.

    Written by hand. `notes` and `owned_format` are absent by construction --
    what someone privately thought of a film, and whether they own it, are not
    part of a showcase.
    """

    id: uuid.UUID
    # The page's URL key (/shelf/<slug>/); null only for a row older than the
    # slug column, which the app falls back to the id for.
    slug: str | None = None
    type: ItemType
    title: str
    year: int | None
    creator: str | None
    cover_url: str | None
    status: ItemStatus
    rating: int | None
    favorite: bool
    finished_at: date | None
    genres: list[str]
    # Curated tags in labelled groups; whether the owner edited them is not
    # published.
    tags: list[PublicTag]
    community_score: float | None
    platforms: list[str]
    created_at: datetime
    # Derived, never the column: whether a copy is physical, digital or
    # borrowed stays private, and only "on the want list" is published.
    wanted: bool
    # The copy on the shelf. Its cart ID, region, format source and dates of
    # acquisition are not part of a showcase.
    release_date: date | None
    platform: str | None
    physical_format: PhysicalFormat | None
    disc_format: MovieDiscFormat | None
    completeness: Completeness | None
    # The "normally" figure to the nearest hour, for a card that has one line.
    time_to_beat_hours: int | None
    # Up next (D2): whether this is the game being played next. When it was
    # pinned stays private.
    pinned: bool
    # The open run's start on an active or paused game, else null: after a
    # replay or Try again, "Started" and "Playing since" differ. On the list
    # too, so the shelf's Now playing band needs no second request.
    playing_since: date | None = None
    # Play states: when a paused game was set aside, and every dated finish
    # (replays included), ascending. The playthrough rows stay admin-only.
    paused_on: date | None = None
    finishes: list[date] = []
    # Finished runs, dated or not: the poster's ×n mark, and the number a
    # finish takes when earlier ones were never dated.
    times_completed: int = 0
    # The latest journal day, date only: the Now playing bands order by it
    # and the Continue card says "last played". Minutes and notes stay
    # on the diary and the owner's journal.
    last_played_on: date | None = None
    # A one-line opinion, public wherever the item is (migration 0036).
    take: str | None = None


class PublicListEntry(BaseModel):
    position: int
    entry_note: str | None
    item: PublicItemOut


class PublicListOut(BaseModel):
    slug: str
    title: str
    description: str | None
    entries: list[PublicListEntry]


class PublicTimeToBeat(BaseModel):
    """IGDB's community times, in hours; a figure nobody submitted is null."""

    hastily: float | None
    normally: float | None
    completely: float | None
    count: int | None


class PublicItemCard(BaseModel):
    """The minimum a cover strip needs, so it costs no second request."""

    id: uuid.UUID
    slug: str | None = None
    type: ItemType
    title: str
    cover_url: str | None


class PublicItemDetailOut(PublicItemOut):
    """One item for its own page: the list fields plus what only it shows."""

    description: str | None
    community_votes: int | None
    started_at: date | None
    similar_in_collection: list[PublicItemCard]
    themes: list[str]
    time_to_beat: PublicTimeToBeat | None
    # A comic's run, issues and editions; null for every other type.
    comic: PublicComicDetail | None = None
    # 1-based place among public items of the same type, oldest first (the
    # rule of frontend/src/lib/catalogue.js). Not named catalogue_*: smoke's
    # PRIVATE_KEYS matches that.
    shelf_number: int | None = None
    # The sorted, distinct days this item has play sessions: dates only, never
    # minutes or notes (the diary's rule). Feeds the Activity block.
    play_days: list[date] = []
    # The public lists this item sits in, positions renumbered over public
    # items (public/lists.py).
    lists: list[PublicItemList] = []


class PublicFormatCounts(BaseModel):
    """Owned public copies on one key-card platform, by physical format.

    Unknown is its own count and never folded into the cartridges: a copy
    whose format was not recorded may be a Game-Key Card.
    """

    game_card: int
    game_key_card: int
    code_in_box: int
    unknown: int
    total: int


class PublicStatsOut(BaseModel):
    """Aggregates over the public rows only."""

    total: int
    by_type: dict[str, int]
    by_status: dict[str, int]
    rating_histogram: dict[str, int]
    finishes_by_month: dict[str, int]
    # `total` includes the want list; the hero number is what is owned.
    owned: int
    # Finished games still owned: `by_status.finished` less the ones sold or
    # given away, so a share of `owned` stays at or under 100%.
    finished_owned: int
    finished_this_year: int
    # Null, not 0, when nothing is rated: 0 would read as the lowest score.
    average_rating: float | None
    by_platform: dict[str, int]
    # Keyed by IGDB platform id, for key-card platforms only.
    by_format: dict[str, PublicFormatCounts]


class PublicDiaryEntry(BaseModel):
    """One day a public game was played. Written by hand: the session's note
    is the owner's and is absent by construction, as is any other item field
    the shelf does not already show."""

    item_id: uuid.UUID
    item_slug: str | None = None
    title: str
    cover_url: str | None
    platform: str | None
    played_on: date
    minutes: int | None
