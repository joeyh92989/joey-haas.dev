"""TMDB -- films.

Authentication is the v4 Bearer token. TMDB documents the v3 api_key parameter
and the v4 token as granting identical access; the token wins here only because
it is one credential across both API versions.

Covers are hotlinked, which is TMDB's documented intent. Nothing is cached
locally: Render's free tier has an ephemeral disk, so a cache would be lost on
every restart while still being a data-retention surface.

TMDB requires attribution wherever this data is shown -- see the collection
page footer.
"""

from __future__ import annotations

import asyncio
import logging
import math

import httpx2

import http_pool
from config import Config
from models import ItemType
from sources import tmdb_tv
from sources.base import (
    SourceDetail,
    SourceError,
    SourceNotConfigured,
    SourceRateLimited,
    SourceResult,
    Throttle,
    read_json,
    year_from_date,
)
from sources.tmdb_discover import DiscoverRow, parse_discover

logger = logging.getLogger(__name__)

API_ROOT = "https://api.themoviedb.org/3"
IMAGE_ROOT = "https://image.tmdb.org/t/p"
POSTER_SIZE = "w342"
THUMBNAIL_SIZE = "w185"
SEARCH_LIMIT = 10
TIMEOUT = 10.0
# One retry on a 429 or 5xx, after this many seconds (a numeric Retry-After
# shorter than MAX_RETRY_WAIT replaces it).
RETRY_DELAY = 1.0
MAX_RETRY_WAIT = 5.0
WATCH_REGION = "US"
http_pool.register("tmdb", timeout=TIMEOUT)

# The one-line version, for the intake tiles' status text.
SHORT_REASON = "Needs a TMDB_API_TOKEN on the API; movies are off until it is set."


# The detail call: credits for the director, keywords for the recommendation
# engine's facets. One request either way (append_to_response).
DETAIL_PARAMS = {"append_to_response": "credits,keywords"}


def discover_params(provider_ids: tuple[int, ...], page: int) -> dict[str, str]:
    """The query of one discover page: titles `flatrate` on any of
    `provider_ids` in the US (ids are OR-joined), most popular first. The
    fixture recorder builds its query here too
    (scripts/record_watching_fixtures.py)."""
    return {
        "watch_region": WATCH_REGION,
        "with_watch_providers": "|".join(str(i) for i in provider_ids),
        "with_watch_monetization_types": "flatrate",
        "include_adult": "false",
        "sort_by": "popularity.desc",
        "page": str(page),
    }


class TmdbSource:
    """Film metadata from TMDB."""

    source_name = "tmdb"
    item_type = ItemType.MOVIE

    def __init__(self, config: Config) -> None:
        self._token = config.tmdb_api_token
        # TMDB's own documentation puts the ceiling "somewhere in the 40
        # requests per second range" and says it could change at any time.
        # 20/s leaves headroom without making the picker feel slow.
        self._throttle = Throttle(min_interval=0.05)

    def configured(self) -> bool:
        return bool(self._token)

    def _require_token(self) -> str:
        if not self._token:
            raise SourceNotConfigured(self.source_name, "TMDB_API_TOKEN is not set")
        return self._token

    async def _get(self, path: str, params: dict) -> dict:
        """One GET, retried once after a 429 or 5xx (a transient failure)."""
        token = self._require_token()
        headers = {"Authorization": f"Bearer {token}", "accept": "application/json"}
        for attempt in (1, 2):
            await self._throttle.wait()
            try:
                async with http_pool.client_for("tmdb") as client:
                    response = await client.get(
                        f"{API_ROOT}{path}", params=params, headers=headers
                    )
            except httpx2.HTTPError as error:
                raise SourceError(
                    self.source_name, f"request failed: {error}"
                ) from error

            logger.info("tmdb GET %s -> %s", path, response.status_code)

            transient = response.status_code == 429 or response.status_code >= 500
            if transient and attempt == 1:
                await asyncio.sleep(self._retry_wait(response))
                continue
            if response.status_code == 429:
                raise SourceRateLimited(self.source_name, "rate limited by TMDB")
            if response.status_code >= 400:
                raise SourceError(
                    self.source_name, f"HTTP {response.status_code} from TMDB"
                )
            return read_json(response, self.source_name, dict)
        raise AssertionError("unreachable")  # pragma: no cover

    @staticmethod
    def _retry_wait(response: httpx2.Response) -> float:
        """Seconds to wait before the retry: a finite, non-negative Retry-After, capped
        at MAX_RETRY_WAIT, else RETRY_DELAY."""
        try:
            wait = float(response.headers["retry-after"])
        except (KeyError, ValueError):
            return RETRY_DELAY
        if not math.isfinite(wait) or wait < 0:
            return RETRY_DELAY
        return min(wait, MAX_RETRY_WAIT)

    def _image_url(self, poster_path: str | None, size: str) -> str | None:
        return f"{IMAGE_ROOT}/{size}{poster_path}" if poster_path else None

    def _parse_search(self, payload: dict) -> list[SourceResult]:
        """Maps a /search/movie body onto picker rows.

        Split out from search() so the mapping is tested against a recorded
        response rather than a mocked HTTP client.
        """
        return [
            SourceResult(
                external_id=str(row["id"]),
                title=row.get("title") or row.get("original_title") or "",
                year=year_from_date(row.get("release_date")),
                thumbnail_url=self._image_url(row.get("poster_path"), THUMBNAIL_SIZE),
            )
            for row in payload.get("results", [])[:SEARCH_LIMIT]
        ]

    def _parse_detail(self, payload: dict) -> SourceDetail:
        """Maps a /movie/{id} body onto Item's columns plus the snapshot."""
        crew = (payload.get("credits") or {}).get("crew") or []
        directors = [
            member.get("name")
            for member in crew
            if member.get("job") == "Director" and member.get("name")
        ]
        keywords = [
            entry["name"]
            for entry in (payload.get("keywords") or {}).get("keywords") or []
            if entry.get("name")
        ]
        metadata = {
            "genres": [g["name"] for g in payload.get("genres") or []],
            "description": payload.get("overview") or None,
            "community_score": payload.get("vote_average"),
            "community_votes": payload.get("vote_count"),
            "runtime_minutes": payload.get("runtime"),
            "original_language": payload.get("original_language"),
            "release_date": payload.get("release_date") or None,
        }
        # Absent rather than empty when TMDB lists none (sources/README.md).
        if keywords:
            metadata["keywords"] = keywords
        return SourceDetail(
            external_id=str(payload["id"]),
            title=payload.get("title") or payload.get("original_title") or "",
            year=year_from_date(payload.get("release_date")),
            creator=", ".join(directors) or None,
            cover_url=self._image_url(payload.get("poster_path"), POSTER_SIZE),
            source_metadata=metadata,
        )

    async def search(
        self,
        query: str,
        year: int | None = None,
        platform: str | None = None,
    ) -> list[SourceResult]:
        """Candidate films for `query`, most relevant first.

        `platform` is accepted for interface compatibility and ignored: a film
        does not have one.
        """
        params = {"query": query, "include_adult": "false"}
        if year is not None:
            params["year"] = str(year)
        return self._parse_search(await self._get("/search/movie", params))

    async def fetch(self, external_id: str) -> SourceDetail:
        """Full detail for one TMDB film id, with the directing credit and the
        keywords."""
        payload = await self._get(f"/movie/{external_id}", DETAIL_PARAMS)
        return self._parse_detail(payload)

    async def search_tv(
        self, query: str, year: int | None = None
    ) -> list[SourceResult]:
        """Candidate shows for `query` (`year` is the first air year)."""
        params = {"query": query, "include_adult": "false"}
        if year is not None:
            params["first_air_date_year"] = str(year)
        return tmdb_tv.parse_search(await self._get("/search/tv", params))

    async def fetch_tv(self, external_id: str) -> SourceDetail:
        """Full detail for one TMDB show id, keywords appended. When no show-level
        runtime exists, season 1 is fetched once for its episode runtimes."""
        payload = await self._get(f"/tv/{external_id}", tmdb_tv.DETAIL_PARAMS)
        season = None
        seasons = tmdb_tv.regular_seasons(payload)
        if tmdb_tv.episode_runtime(payload) is None and seasons:
            first = seasons[0]["season_number"]
            season = await self._get(f"/tv/{external_id}/season/{first}", {})
        return tmdb_tv.parse_detail(payload, season)

    async def discover(
        self, media_type: str, provider_ids: tuple[int, ...], page: int
    ) -> tuple[list[DiscoverRow], int]:
        """One page of the titles `flatrate` on any of `provider_ids` in the US
        (ids are OR-joined: a service and its ad tier are one query), most
        popular first, with the result's total page count. `media_type` is
        `movie` or `tv`."""
        payload = await self._get(
            f"/discover/{media_type}", discover_params(provider_ids, page)
        )
        return parse_discover(media_type, payload), int(payload.get("total_pages") or 0)

    async def fetch_title(self, media_type: str, tmdb_id: int) -> SourceDetail:
        """Detail for a film (`movie`) or a show (`tv`) by TMDB id."""
        if media_type == "tv":
            return await self.fetch_tv(str(tmdb_id))
        return await self.fetch(str(tmdb_id))

    async def watch_providers(self, media_type: str, tmdb_id: int) -> set[int]:
        """The TMDB provider ids streaming a title `flatrate` in the US now
        (`/{movie|tv}/{id}/watch/providers`). Empty when TMDB lists no US
        flatrate for it; a failed call raises a SourceError, so a caller can
        tell "nowhere" from "unknown"."""
        payload = await self._get(f"/{media_type}/{tmdb_id}/watch/providers", {})
        return parse_watch_providers(payload)


def parse_watch_providers(payload: dict) -> set[int]:
    """The US flatrate provider ids of a watch/providers body."""
    results = payload.get("results")
    region = results.get(WATCH_REGION) if isinstance(results, dict) else None
    rows = region.get("flatrate") if isinstance(region, dict) else None
    return {
        row["provider_id"]
        for row in rows or []
        if isinstance(row, dict) and isinstance(row.get("provider_id"), int)
    }
