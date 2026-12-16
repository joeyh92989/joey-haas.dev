"""IGDB -- video games.

Authentication is a Twitch client-credentials token. Confirmed against the live
API on 2026-09-01, because api-docs.igdb.com was unreachable during research:
the token comes back as `bearer` with expires_in of about 65 days, and queries
are Apicalypse bodies POSTed to /v4/games with Client-ID and Authorization
headers.

The token is cached on the instance and refreshed on 401. Fetching one per
request would spend a round trip on every lookup for a credential that lasts two
months.

`first_release_date` is a Unix timestamp, not a date string -- the shared
year_from_date helper would read 1559001600 as the year 1559. That is the one
place this source genuinely differs from the others.

Covers are hotlinked, which is the documented pattern. IGDB requires no
attribution; the collection page credits it anyway.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterable
from datetime import UTC, datetime

import httpx2

import http_pool
from config import Config
from models import ItemType
from sources.base import (
    SourceDetail,
    SourceError,
    SourceNotConfigured,
    SourceRateLimited,
    SourceResult,
    SourceUnavailable,
    Throttle,
    read_json,
)

logger = logging.getLogger(__name__)

TOKEN_URL = "https://id.twitch.tv/oauth2/token"
API_ROOT = "https://api.igdb.com/v4"
IMAGE_ROOT = "https://images.igdb.com/igdb/image/upload"
# IGDB's own game pages. A snapshot keeps a URL only under this prefix, and
# What's next links only to one (public_outputs.py).
IGDB_URL_PREFIX = "https://www.igdb.com/"
COVER_SIZE = "t_cover_big"
THUMBNAIL_SIZE = "t_cover_small"
SEARCH_LIMIT = 10
TIMEOUT = 15.0
http_pool.register("igdb", timeout=TIMEOUT)

# IGDB platform ids, resolved from its own /v4/platforms endpoint rather than
# guessed. Keys are normalized -- lowercased, non-alphanumerics collapsed --
# because this is matched against free text a model read off a game case.
#
# The point of this map is Star Fox: IGDB holds a 1993 release and a 2026 one
# under exactly that title, so no amount of string comparison separates them
# and only the platform does.
PLATFORM_IDS = {
    "nintendo switch 2": 508,
    "switch 2": 508,
    "nintendo switch": 130,
    "switch": 130,
    "playstation 5": 167,
    "ps5": 167,
    "playstation 4": 48,
    "ps4": 48,
    "xbox series x s": 169,
    "xbox series x": 169,
    "xbox series s": 169,
    "xbox one": 49,
    "pc microsoft windows": 6,
    "pc": 6,
    "windows": 6,
    "steam": 6,
    "nintendo 3ds": 37,
    "3ds": 37,
    "wii u": 41,
    "nintendo 64": 4,
    "n64": 4,
}

# Display names for the ids above, used to resolve an item's `platform` from
# its `platform_id` on the server (formats.py). Every id in PLATFORM_IDS must
# appear here; a test enforces it.
PLATFORM_NAMES = {
    508: "Nintendo Switch 2",
    130: "Nintendo Switch",
    4: "Nintendo 64",
    167: "PlayStation 5",
    48: "PlayStation 4",
    169: "Xbox Series X|S",
    49: "Xbox One",
    6: "PC",
    37: "Nintendo 3DS",
    41: "Wii U",
}

_PLATFORM_NOISE = re.compile(r"[^a-z0-9]+")


def platform_id(name: str | None) -> int | None:
    """The IGDB platform id for free text off a case, or None.

    Deliberately forgiving about punctuation and casing, and deliberately
    strict about everything else: an unrecognised platform yields None and the
    search runs unfiltered, which is the same behaviour as not knowing the
    platform at all. Guessing would be worse than not filtering.
    """
    if not name:
        return None
    key = _PLATFORM_NOISE.sub(" ", name.casefold()).strip()
    if key in PLATFORM_IDS:
        return PLATFORM_IDS[key]
    # "Nintendo Switch 2 Edition" and similar: fall back to the longest known
    # name the text contains, so the more specific console wins over the less.
    matches = [known for known in PLATFORM_IDS if known in key]
    if matches:
        return PLATFORM_IDS[max(matches, key=len)]
    return None


# Keep in step with GAME_FIELDS in scripts/record_igdb_fixtures.py, and
# re-record the fixtures when this changes.
FIELDS = (
    "fields name,first_release_date,cover.image_id,genres.name,genres.id,"
    "summary,rating,aggregated_rating,total_rating,total_rating_count,"
    "platforms.name,platforms.id,involved_companies.company.name,"
    "involved_companies.developer,similar_games,themes.name,themes.id,"
    "keywords.name,game_modes.name,player_perspectives.name,hypes,"
    "game_status.status,url;"
)
TIME_TO_BEAT_FIELDS = "fields game_id,hastily,normally,completely,count;"

# Rows per batched request. IGDB answers up to 500, and the default is 10, so
# every batched query states its limit.
BATCH = 100

# Keywords run to dozens on a popular game, and the query language cannot
# trim an expanded array. Only Radar's upcoming lane (parse_upcoming) trims
# them; the detail snapshot keeps every one for the recommendation engine.
KEYWORD_LIMIT = 10


def year_from_unix(value: int | None) -> int | None:
    """The year of a Unix timestamp, or None.

    IGDB alone returns release dates as epoch seconds. Passing one to
    year_from_date would silently yield 1559 from 1559001600 -- a plausible
    -looking year that would then filter the candidate list in shelf/matching.py and
    hide the right answer.
    """
    if not isinstance(value, int):
        return None
    try:
        return datetime.fromtimestamp(value, tz=UTC).year
    except (OverflowError, OSError, ValueError):
        return None


def date_from_unix(value: int | None) -> str | None:
    """The ISO date of a Unix timestamp, or None."""
    if not isinstance(value, int):
        return None
    try:
        return datetime.fromtimestamp(value, tz=UTC).date().isoformat()
    except (OverflowError, OSError, ValueError):
        return None


def _names(row: dict, field: str) -> list[str]:
    return [entry["name"] for entry in row.get(field) or [] if entry.get("name")]


# Radar's lane 3 (E8c): upcoming release dates on the owner's platforms.
# release_dates, not games.first_release_date, which is the earliest date on
# any platform (live, 2026-09-27: Persona 4 Revival's Switch 2 date is later).
UPCOMING_FIELDS = (
    "fields date,date_format,platform,status,"
    "game.id,game.name,game.hypes,game.game_type,game.cover.image_id,"
    "game.genres.name,game.themes.name,game.keywords.name,"
    "game.game_modes.name,game.player_perspectives.name,game.similar_games;"
)
# Main game, remake, remaster, expanded game, port (IGDB /v4/game_types).
UPCOMING_GAME_TYPES = frozenset({0, 8, 9, 10, 11})
# Cancelled, and the two Switch 2 patch releases (/v4/release_date_statuses).
UPCOMING_EXCLUDED_STATUSES = frozenset({5, 35, 36})
UPCOMING_MIN_HYPES = 5
UPCOMING_PAGE = 500
UPCOMING_MAX_PAGES = 4
# /v4/date_formats: YYYYMMDD, YYYYMM, YYYY, then four quarters; 7 is TBD.
_DATE_PRECISION = {
    0: "day",
    1: "month",
    2: "year",
    3: "quarter",
    4: "quarter",
    5: "quarter",
    6: "quarter",
}


def parse_upcoming(rows: list[dict], platform_ids: frozenset[int]) -> list[dict]:
    """IGDB release dates on the owner's platforms, as Radar's lane-3 rows.

    One row per (game, platform), the earliest date winning. Keeps main
    games, remakes, remasters, expanded games and ports with at least
    UPCOMING_MIN_HYPES follows; drops cancelled releases, Switch 2 patch
    releases and a date IGDB has as TBD. `snapshot` carries the keys Play
    Next's profile reads.
    """
    found: dict[tuple[int, int], dict] = {}
    for row in rows:
        game = row.get("game")
        platform = row.get("platform")
        if not isinstance(game, dict) or platform not in platform_ids:
            continue
        date_format = row.get("date_format")
        precision = (
            _DATE_PRECISION.get(date_format) if date_format is not None else None
        )
        released = date_from_unix(row.get("date"))
        if precision is None or released is None:
            continue
        if row.get("status") in UPCOMING_EXCLUDED_STATUSES:
            continue
        if game.get("game_type", 0) not in UPCOMING_GAME_TYPES:
            continue
        raw_hypes = game.get("hypes")
        hypes = raw_hypes if isinstance(raw_hypes, int) else 0
        if hypes < UPCOMING_MIN_HYPES or not isinstance(game.get("id"), int):
            continue
        if not (game.get("name") or "").strip():
            continue  # nothing to show or to add to the shelf
        key = (game["id"], platform)
        if key in found and found[key]["release_date"] <= released:
            continue
        image_id = (game.get("cover") or {}).get("image_id")
        found[key] = {
            "igdb_id": game["id"],
            "title": game.get("name") or "",
            "cover_url": f"{IMAGE_ROOT}/{COVER_SIZE}/{image_id}.jpg"
            if image_id
            else None,
            "platform_id": platform,
            "release_date": released,
            "release_precision": precision,
            "hypes": hypes,
            "snapshot": {
                "genres": _names(game, "genres"),
                "themes": _names(game, "themes"),
                "keywords": _names(game, "keywords")[:KEYWORD_LIMIT],
                "game_modes": _names(game, "game_modes"),
                "player_perspectives": _names(game, "player_perspectives"),
                "similar_games": [
                    other
                    for other in game.get("similar_games") or []
                    if isinstance(other, int)
                ],
                "hypes": hypes,
            },
        }
    return sorted(found.values(), key=lambda row: (row["release_date"], row["igdb_id"]))


def _ids(row: dict, field: str) -> list[int]:
    return [entry["id"] for entry in row.get(field) or [] if "id" in entry]


class IgdbSource:
    """Video game metadata from IGDB."""

    source_name = "igdb"
    item_type = ItemType.GAME

    def __init__(self, config: Config) -> None:
        self._client_id = config.igdb_client_id
        self._client_secret = config.igdb_client_secret
        self._token: str | None = None
        # IGDB documents 4 requests per second per Client ID. The live API
        # returns no rate-limit headers to confirm against, so this stays
        # conservative.
        self._throttle = Throttle(min_interval=0.25)

    def configured(self) -> bool:
        return bool(self._client_id and self._client_secret)

    def _require_credentials(self) -> tuple[str, str]:
        if not self._client_id or not self._client_secret:
            raise SourceNotConfigured(
                self.source_name,
                "IGDB_CLIENT_ID and IGDB_CLIENT_SECRET are not both set",
            )
        return self._client_id, self._client_secret

    async def _fetch_token(self) -> str:
        client_id, client_secret = self._require_credentials()
        try:
            async with http_pool.client_for("igdb") as client:
                response = await client.post(
                    TOKEN_URL,
                    data={
                        "client_id": client_id,
                        "client_secret": client_secret,
                        "grant_type": "client_credentials",
                    },
                )
        except httpx2.HTTPError as error:
            raise SourceUnavailable(
                self.source_name, f"token request failed: {type(error).__name__}"
            ) from None

        if response.status_code >= 500:
            raise SourceUnavailable(
                self.source_name,
                f"HTTP {response.status_code} from Twitch while getting a token",
            )
        if response.status_code >= 400:
            raise SourceError(
                self.source_name,
                f"HTTP {response.status_code} from Twitch while getting a token",
            )

        token = read_json(response, self.source_name, dict).get("access_token")
        if not token:
            raise SourceError(self.source_name, "Twitch returned no access token")

        logger.info("igdb obtained a new app token")
        self._token = token
        return token

    async def _query(self, body: str, endpoint: str = "games") -> list[dict]:
        """Runs one Apicalypse query, refreshing the token once on a 401.

        `endpoint` names the /v4 resource. Games is the default; time to beat
        and platforms are separate resources with the same auth and limits.
        """
        client_id, _ = self._require_credentials()
        token = self._token or await self._fetch_token()

        for attempt in (1, 2):
            await self._throttle.wait()
            headers = {
                "Client-ID": client_id,
                "Authorization": f"Bearer {token}",
                "Accept": "application/json",
            }
            try:
                async with http_pool.client_for("igdb") as client:
                    response = await client.post(
                        f"{API_ROOT}/{endpoint}", content=body, headers=headers
                    )
            except httpx2.HTTPError as error:
                raise SourceUnavailable(
                    self.source_name, f"request failed: {type(error).__name__}"
                ) from None

            logger.info("igdb POST /v4/%s -> %s", endpoint, response.status_code)

            if response.status_code == 401 and attempt == 1:
                # The app token lasts about two months, so this is rare -- but
                # when it does expire the fix is a new token, not an error.
                self._token = None
                token = await self._fetch_token()
                continue
            if response.status_code == 429:
                raise SourceRateLimited(self.source_name, "rate limited by IGDB")
            if response.status_code >= 500:
                raise SourceUnavailable(
                    self.source_name, f"HTTP {response.status_code} from IGDB"
                )
            if response.status_code >= 400:
                raise SourceError(
                    self.source_name, f"HTTP {response.status_code} from IGDB"
                )
            return read_json(response, self.source_name, list)

        raise SourceError(self.source_name, "authentication failed twice")

    def _image_url(self, row: dict, size: str) -> str | None:
        image_id = (row.get("cover") or {}).get("image_id")
        return f"{IMAGE_ROOT}/{size}/{image_id}.jpg" if image_id else None

    def _parse_search(self, payload: list[dict]) -> list[SourceResult]:
        """Maps a games query onto picker rows."""
        return [
            SourceResult(
                external_id=str(row["id"]),
                title=row.get("name") or "",
                year=year_from_unix(row.get("first_release_date")),
                thumbnail_url=self._image_url(row, THUMBNAIL_SIZE),
            )
            for row in payload[:SEARCH_LIMIT]
        ]

    def _time_to_beat(self, row: dict) -> dict | None:
        """One game_time_to_beats row as hours to one decimal.

        The source is seconds. A figure nobody submitted is missing or zero
        and is dropped, never stored as 0; with no figure left, None.
        """
        hours = {
            key: round(row[key] / 3600, 1)
            for key in ("hastily", "normally", "completely")
            if isinstance(row.get(key), int) and row[key] > 0
        }
        if not hours:
            return None
        if isinstance(row.get("count"), int):
            hours["count"] = row["count"]
        return hours

    async def _times_to_beat(self, ids: list[str]) -> dict[str, dict]:
        """Time to beat for up to BATCH games, keyed by external_id.

        A game with no submissions is simply absent from the response.
        """
        if not ids:
            return {}
        payload = await self._query(
            f"where game_id = ({','.join(ids)}); {TIME_TO_BEAT_FIELDS} limit {BATCH};",
            endpoint="game_time_to_beats",
        )
        times = {}
        for row in payload:
            hours = self._time_to_beat(row)
            if hours is not None and row.get("game_id") is not None:
                times[str(row["game_id"])] = hours
        return times

    def _parse_detail(
        self, row: dict, time_to_beat: dict | None = None
    ) -> SourceDetail:
        """Maps one game onto Item's columns plus the snapshot."""
        developers = [
            (involved.get("company") or {}).get("name")
            for involved in row.get("involved_companies") or []
            if involved.get("developer") and (involved.get("company") or {}).get("name")
        ]
        snapshot = {
            "genres": _names(row, "genres"),
            # IGDB's own page, for What's next's link (showcase spec,
            # K7). Kept only when it is on igdb.com.
            "url": row.get("url")
            if str(row.get("url") or "").startswith(IGDB_URL_PREFIX)
            else None,
            "description": row.get("summary") or None,
            "community_score": row.get("total_rating") or row.get("rating"),
            "community_votes": row.get("total_rating_count"),
            "critic_score": row.get("aggregated_rating"),
            "platforms": _names(row, "platforms"),
            # Kept for a future recommendation engine, which is the only
            # reason this field is requested at all.
            "similar_games": row.get("similar_games") or [],
            "themes": _names(row, "themes"),
            # Every keyword: the recommendation engine weighs each by how few
            # of the collection's items carry it, so the long tail is the point.
            "keywords": _names(row, "keywords"),
            "game_modes": _names(row, "game_modes"),
            "player_perspectives": _names(row, "player_perspectives"),
            "genre_ids": _ids(row, "genres"),
            "theme_ids": _ids(row, "themes"),
            "platform_ids": _ids(row, "platforms"),
        }
        # Optional keys are absent rather than null or zero, so a reader can
        # tell "IGDB said nothing" from a value.
        released = date_from_unix(row.get("first_release_date"))
        if released:
            snapshot["first_release_date"] = released
        if isinstance(row.get("hypes"), int):
            snapshot["hypes"] = row["hypes"]
        # Live, IGDB returns game_status only for games that are not simply
        # released (cancelled, early access...); released games come back
        # null. So a missing status means unknown, and the name is stored as
        # given. The deprecated `status` field is not read.
        status = (row.get("game_status") or {}).get("status")
        if status:
            snapshot["release_status"] = status
        if time_to_beat:
            snapshot["time_to_beat"] = time_to_beat
        return SourceDetail(
            external_id=str(row["id"]),
            title=row.get("name") or "",
            year=year_from_unix(row.get("first_release_date")),
            creator=", ".join(dict.fromkeys(name for name in developers if name))
            or None,
            cover_url=self._image_url(row, COVER_SIZE),
            source_metadata=snapshot,
        )

    async def search(
        self,
        query: str,
        year: int | None = None,
        platform: str | None = None,
    ) -> list[SourceResult]:
        """Candidate games for `query`, narrowed to `platform` when known.

        IGDB's search does not take a year filter, so `year` is accepted for
        interface compatibility and applied later by the matching layer.

        The platform filter is what makes a shelf of current-generation games
        resolvable at all. IGDB's relevance ranking is weak for short titles:
        searching "Star Fox" returns Super Weekend, Zero and 64 3D before the
        game actually called Star Fox, and holds two releases under that exact
        title anyway. Filtering to the console collapses that to one right
        answer.

        A filter that returns nothing falls back to the unfiltered search
        rather than reporting no match. A misread platform should cost
        precision, never the item.
        """
        escaped = query.replace('"', '\\"')
        wanted = platform_id(platform)

        if wanted is not None:
            filtered = await self._query(
                f'search "{escaped}"; where platforms = ({wanted}); '
                f"{FIELDS} limit {SEARCH_LIMIT};"
            )
            if filtered:
                return self._parse_search(filtered)
            logger.info(
                "igdb no %s results for %r on platform %s; retrying unfiltered",
                self.source_name,
                query,
                wanted,
            )

        payload = await self._query(
            f'search "{escaped}"; {FIELDS} limit {SEARCH_LIMIT};'
        )
        return self._parse_search(payload)

    async def fetch(self, external_id: str) -> SourceDetail:
        """Full detail for one IGDB game id."""
        if not external_id.isdigit():
            raise SourceError(self.source_name, f"invalid IGDB id {external_id!r}")
        payload = await self._query(f"where id = {external_id}; {FIELDS} limit 1;")
        if not payload:
            raise SourceError(self.source_name, f"no game with id {external_id}")
        times = await self._times_to_beat([external_id])
        return self._parse_detail(payload[0], times.get(external_id))

    async def upcoming(self, platform_ids: Iterable[int], now: int) -> list[dict]:
        """Radar's lane 3: release dates after `now` (Unix time) on these
        platforms, UPCOMING_PAGE at a time, at most UPCOMING_MAX_PAGES."""
        ids = frozenset(platform_ids)
        where = f"where platform = ({','.join(map(str, sorted(ids)))}) & date > {now};"
        rows: list[dict] = []
        for page in range(UPCOMING_MAX_PAGES):
            batch = await self._query(
                f"{UPCOMING_FIELDS} {where} sort date asc; "
                f"limit {UPCOMING_PAGE}; offset {page * UPCOMING_PAGE};",
                endpoint="release_dates",
            )
            rows.extend(batch)
            if len(batch) < UPCOMING_PAGE:
                break
        else:
            # The hype floor is applied after paging, so a full cap can hide
            # far-dated games; say so rather than lose them silently.
            logger.warning(
                "igdb upcoming: stopped at %d pages; later release dates not read",
                UPCOMING_MAX_PAGES,
            )
        logger.info("igdb upcoming: %d release dates on %s", len(rows), sorted(ids))
        return parse_upcoming(rows, ids)

    async def fetch_many(self, external_ids: list[str]) -> list[SourceDetail]:
        """Full detail for many IGDB ids, BATCH at a time.

        Two requests per batch -- the games, then their times to beat -- spaced
        by the adapter's throttle. Ids that are not IGDB ids are skipped, and a
        game IGDB no longer has is simply missing from the result; the caller
        counts those. A failed request raises, failing only its batch.
        """
        ids = [external_id for external_id in external_ids if external_id.isdigit()]
        details: list[SourceDetail] = []
        for start in range(0, len(ids), BATCH):
            batch = ids[start : start + BATCH]
            payload = await self._query(
                f"where id = ({','.join(batch)}); {FIELDS} limit {BATCH};"
            )
            times = await self._times_to_beat(batch)
            details.extend(
                self._parse_detail(row, times.get(str(row["id"]))) for row in payload
            )
        return details
