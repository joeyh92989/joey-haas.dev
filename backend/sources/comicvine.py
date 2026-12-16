"""ComicVine -- comics, tracked at the volume level.

A volume is a series, which is the level a physical shelf is organised at: the
row is "Saga", not "Saga #17". Issues are read only as a series' latest few
(fetch_issues), for the pull list and the run bar's released count; which
issues I own is range text on the row (comics/domain.py), never an issue record.

Two things confirmed against the live API rather than the documentation:

ComicVine blocks default HTTP client user agents outright, answering 403 with
"Anonymous Bot or Scraper Blocked". A custom User-Agent is required, not
courteous.

Their documentation states no rate limits at all -- the 200-per-hour figure
repeated elsewhere is community lore, not theirs -- so this throttles at about
one request per second and never fans out.

Strictly non-commercial use; a personal portfolio qualifies. A link back to
Comic Vine is required wherever this data is shown.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date

import httpx2

import http_pool
from comics.domain import issue_number
from config import Config
from models import ItemType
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
from sources.cv_text import paragraphs

logger = logging.getLogger(__name__)

API_ROOT = "https://comicvine.gamespot.com/api"
USER_AGENT = "joey-haas.dev-tracker/1.0 (personal portfolio project)"

# ComicVine's own documentation caps /search at 10 and will not return more.
SEARCH_LIMIT = 10

# Volumes are prefixed 4050- in ComicVine's own id scheme.
VOLUME_PREFIX = "4050"
# Issues are prefixed 4000-.
ISSUE_PREFIX = "4000"

FIELD_LIST = (
    "id,name,start_year,publisher,count_of_issues,image,description,site_detail_url"
)
# The detail call adds the volume's tag lists, which the recommendation
# engine reads as facets. Only fetch asks for them: search rows stay small.
VOLUME_TAG_KEYS = ("characters", "concepts", "teams", "locations")
VOLUME_FIELD_LIST = FIELD_LIST + "," + ",".join(VOLUME_TAG_KEYS)
# A long run lists hundreds of characters; the first ones are its regulars.
CV_TAG_LIMIT = 25
TIMEOUT = 15.0
http_pool.register("comicvine", timeout=TIMEOUT)

# A series' latest issues, newest store date first: enough to cover the next
# four weeks of solicitations, the most recent release and the released count
# in one request per series.
ISSUE_FIELD_LIST = "id,issue_number,name,store_date,cover_date,image,volume"
ISSUE_FETCH_LIMIT = 10

# The all-issues pages (the public issue pages): every issue of a volume with
# its description, a hundred rows to a request, oldest id first. `description`
# is returned on the list endpoint, confirmed against the live API
# (scripts/probe_comicvine_issues.py), so a volume costs ceil(n / 100) calls.
ALL_ISSUES_FIELD_LIST = (
    "id,issue_number,name,store_date,cover_date,image,volume,description"
)
ALL_ISSUES_PAGE = 100
# Id order is stable under offset paging (a new issue lands at the end, not
# in the middle of a walk), which issue_number order is not guaranteed to be.
ALL_ISSUES_SORT = "id:asc"


@dataclass(frozen=True)
class VolumeResult:
    """A search row for the pull list's series search: more than a picker row,
    because choosing between two "Batman"s needs the publisher and the count."""

    external_id: str
    title: str
    year: int | None
    publisher: str | None
    issue_count: int | None
    thumbnail_url: str | None


@dataclass(frozen=True)
class CvIssue:
    """One issue as the public issue pages store it.

    `number` is the whole number comics/domain.py accepts, or None for an issue the
    shelf's ranges cannot hold (only fetch_issue returns those: an edition
    link may point anywhere). `description` is cleaned paragraphs, never HTML.
    """

    cv_id: int
    number: int | None
    name: str | None
    store_date: date | None
    cover_date: date | None
    cover_url: str | None
    large_url: str | None
    description: list[str]


@dataclass(frozen=True)
class IssuePage:
    """One page of a volume's whole-numbered issues and the volume's total."""

    issues: list[CvIssue]
    total: int


@dataclass(frozen=True)
class CvIssueHit:
    """A row of the issue search, for choosing an edition's issue."""

    cv_id: int
    volume_name: str
    number: str
    name: str | None
    thumb_url: str | None
    year: int | None


class SourceNotFound(SourceError):
    """Comic Vine has no object with the requested id."""


def _date(value: object) -> date | None:
    """A Comic Vine date string as a date, or None when absent or malformed."""
    try:
        return date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


class ComicVineSource:
    """Comic series metadata from ComicVine."""

    source_name = "comicvine"
    item_type = ItemType.COMIC

    def __init__(self, config: Config) -> None:
        self._api_key = config.comicvine_api_key
        # No documented limit to design against, and burst detection is
        # reported anecdotally, so this stays slow and never fans out.
        self._throttle = Throttle(min_interval=1.0)

    def configured(self) -> bool:
        return bool(self._api_key)

    def _require_key(self) -> str:
        if not self._api_key:
            raise SourceNotConfigured(self.source_name, "COMICVINE_API_KEY is not set")
        return self._api_key

    async def _get(self, path: str, params: dict) -> dict:
        key = self._require_key()
        await self._throttle.wait()
        query = {"api_key": key, "format": "json", "field_list": FIELD_LIST, **params}
        try:
            async with http_pool.client_for("comicvine") as client:
                response = await client.get(
                    f"{API_ROOT}{path}",
                    params=query,
                    # Required, not courteous: without it ComicVine answers
                    # 403 "Anonymous Bot or Scraper Blocked".
                    headers={"User-Agent": USER_AGENT},
                )
        except httpx2.HTTPError as error:
            # str(error) can embed the full URL, which carries the api_key.
            raise SourceError(
                self.source_name, f"request failed: {type(error).__name__}"
            ) from None

        logger.info("comicvine GET %s -> %s", path, response.status_code)

        if response.status_code == 420:
            # ComicVine's own throttle response.
            raise SourceRateLimited(self.source_name, "throttled by ComicVine")
        if response.status_code == 403:
            raise SourceError(
                self.source_name,
                "403 from ComicVine — the API key or the User-Agent was rejected",
            )
        if response.status_code == 404:
            raise SourceNotFound(self.source_name, "HTTP 404 from ComicVine")
        if response.status_code >= 400:
            raise SourceError(
                self.source_name, f"HTTP {response.status_code} from ComicVine"
            )

        payload = read_json(response, self.source_name, dict)
        # ComicVine reports its own errors inside a 200 body; an unknown id is
        # one of them (status_code 101), confirmed against the live API.
        if payload.get("error") == "Object Not Found":
            raise SourceNotFound(self.source_name, "Object Not Found")
        if payload.get("error") not in (None, "OK"):
            raise SourceError(self.source_name, str(payload["error"]))
        return payload

    def _image_url(self, row: dict, key: str) -> str | None:
        return (row.get("image") or {}).get(key) or None

    def _parse_search(self, payload: dict) -> list[SourceResult]:
        """Maps a /search body onto picker rows."""
        return [
            SourceResult(
                external_id=str(row["id"]),
                title=row.get("name") or "",
                year=year_from_date(row.get("start_year")),
                thumbnail_url=self._image_url(row, "icon_url"),
                publisher=(row.get("publisher") or {}).get("name"),
                issue_count=row.get("count_of_issues"),
            )
            for row in payload.get("results") or []
        ][:SEARCH_LIMIT]

    def _parse_detail(self, payload: dict) -> SourceDetail:
        """Maps a /volume body onto Item's columns plus the snapshot."""
        row = payload.get("results") or {}
        publisher = (row.get("publisher") or {}).get("name")
        metadata = {
            # ComicVine exposes no community rating at all, so there is
            # deliberately no community_score key here rather than a null
            # one pretending the field exists.
            "genres": [],
            "description": row.get("description") or None,
            "publisher": publisher,
            "issue_count": row.get("count_of_issues"),
            "start_year": row.get("start_year"),
            "source_url": row.get("site_detail_url"),
        }
        for key in VOLUME_TAG_KEYS:
            names = [
                entry["name"]
                for entry in row.get(key) or []
                if isinstance(entry, dict) and entry.get("name")
            ][:CV_TAG_LIMIT]
            if names:
                metadata[key] = names
        return SourceDetail(
            external_id=str(row["id"]),
            title=row.get("name") or "",
            year=year_from_date(row.get("start_year")),
            # The publisher is the closest thing to a creator at volume level:
            # writers and artists belong to issues, which are out of scope.
            creator=publisher,
            cover_url=self._image_url(row, "medium_url"),
            source_metadata=metadata,
        )

    def _parse_volumes(self, payload: dict) -> list[VolumeResult]:
        """Maps a /search body onto series-search rows."""
        return [
            VolumeResult(
                external_id=str(row["id"]),
                title=row.get("name") or "",
                year=year_from_date(row.get("start_year")),
                publisher=(row.get("publisher") or {}).get("name"),
                issue_count=row.get("count_of_issues"),
                thumbnail_url=self._image_url(row, "icon_url"),
            )
            for row in payload.get("results") or []
        ][:SEARCH_LIMIT]

    def _parse_issues(self, payload: dict, volume_id: str) -> list[dict]:
        """Maps an /issues body onto the snapshot's issue entries.

        Refuses an answer holding another volume's issue: if ComicVine ever
        stopped applying the volume filter, a series would otherwise fill with
        the whole catalogue's newest issues.
        """
        rows = payload.get("results") or []
        if any(str((row.get("volume") or {}).get("id")) != volume_id for row in rows):
            raise SourceError(
                self.source_name, "the /issues volume filter was not applied"
            )
        return [
            {
                "number": str(row.get("issue_number") or "").strip(),
                "name": row.get("name") or None,
                "store_date": row.get("store_date") or None,
                "cover_date": row.get("cover_date") or None,
                "cover_url": self._image_url(row, "medium_url"),
            }
            for row in rows
        ]

    async def search_volumes(self, query: str) -> list[VolumeResult]:
        """Series for the pull list's search, with publisher and issue count."""
        payload = await self._get(
            "/search/",
            {"query": query, "resources": "volume", "limit": SEARCH_LIMIT},
        )
        return self._parse_volumes(payload)

    async def fetch_issues(self, volume_id: str) -> list[dict]:
        """A volume's latest issues, newest store date first: one request."""
        if not volume_id.isdigit():
            raise SourceError(self.source_name, f"invalid volume id {volume_id!r}")
        payload = await self._get(
            "/issues/",
            {
                "filter": f"volume:{volume_id}",
                "sort": "store_date:desc",
                "limit": ISSUE_FETCH_LIMIT,
                "field_list": ISSUE_FIELD_LIST,
            },
        )
        return self._parse_issues(payload, volume_id)

    def _parse_issue(self, row: dict) -> CvIssue:
        """Maps one issue row (list or detail) onto a CvIssue."""
        return CvIssue(
            cv_id=int(row["id"]),
            number=issue_number(str(row.get("issue_number") or "")),
            name=row.get("name") or None,
            store_date=_date(row.get("store_date")),
            cover_date=_date(row.get("cover_date")),
            cover_url=self._image_url(row, "medium_url"),
            large_url=self._image_url(row, "super_url"),
            description=paragraphs(row.get("description")),
        )

    async def fetch_issue_page(self, volume_id: str, offset: int) -> IssuePage:
        """One page of a volume's issues with descriptions, oldest id first.

        Only whole-numbered issues are returned (the numbers comics/domain.py accepts);
        `total` counts every issue Comic Vine lists, so a caller pages until
        `offset` passes it. An answer naming another volume is refused whole.
        """
        if not volume_id.isdigit():
            raise SourceError(self.source_name, f"invalid volume id {volume_id!r}")
        if offset < 0:
            raise SourceError(self.source_name, f"invalid offset {offset!r}")
        payload = await self._get(
            "/issues/",
            {
                "filter": f"volume:{volume_id}",
                "sort": ALL_ISSUES_SORT,
                "limit": ALL_ISSUES_PAGE,
                "offset": offset,
                "field_list": ALL_ISSUES_FIELD_LIST,
            },
        )
        rows = payload.get("results") or []
        if any(str((row.get("volume") or {}).get("id")) != volume_id for row in rows):
            raise SourceError(
                self.source_name, "the /issues volume filter was not applied"
            )
        total = payload.get("number_of_total_results")
        if isinstance(total, bool) or not isinstance(total, int) or total < 0:
            # Reading a missing total as 0 would mark the series complete.
            raise SourceError(self.source_name, "no result count in the /issues page")
        issues = [self._parse_issue(row) for row in rows]
        return IssuePage(
            issues=[issue for issue in issues if issue.number is not None],
            total=total,
        )

    async def fetch_issue(self, cv_id: int) -> CvIssue | None:
        """One issue by Comic Vine id, or None when Comic Vine has none.

        For an edition's link, so the number may be any whole number or None
        (a half issue, an annual). Any error other than "not found" raises.
        """
        try:
            payload = await self._get(
                f"/issue/{ISSUE_PREFIX}-{int(cv_id)}/",
                {"field_list": ALL_ISSUES_FIELD_LIST},
            )
        except SourceNotFound:
            return None
        row = payload.get("results")
        if not isinstance(row, dict) or not row.get("id"):
            return None
        return self._parse_issue(row)

    async def search_issues(self, query: str) -> list[CvIssueHit]:
        """Issues matching `query`, to pick an edition's issue from."""
        payload = await self._get(
            "/search/",
            {
                "query": query,
                "resources": "issue",
                "limit": SEARCH_LIMIT,
                "field_list": "id,issue_number,name,volume,image,cover_date",
            },
        )
        return [
            CvIssueHit(
                cv_id=int(row["id"]),
                volume_name=(row.get("volume") or {}).get("name") or "",
                number=str(row.get("issue_number") or "").strip(),
                name=row.get("name") or None,
                thumb_url=self._image_url(row, "thumb_url"),
                year=year_from_date(row.get("cover_date")),
            )
            for row in payload.get("results") or []
        ][:SEARCH_LIMIT]

    async def search(
        self,
        query: str,
        year: int | None = None,
        platform: str | None = None,
    ) -> list[SourceResult]:
        """Candidate comic volumes for `query`.

        ComicVine's search takes no year filter, and a comic has no platform,
        so both are accepted for interface compatibility. `year` is applied by
        the matching layer instead.
        """
        payload = await self._get(
            "/search/",
            {"query": query, "resources": "volume", "limit": SEARCH_LIMIT},
        )
        return self._parse_search(payload)

    async def fetch(self, external_id: str) -> SourceDetail:
        """Full detail for one ComicVine volume id."""
        if not external_id.isdigit():
            raise SourceError(self.source_name, f"invalid volume id {external_id!r}")
        payload = await self._get(
            f"/volume/{VOLUME_PREFIX}-{external_id}/",
            {"field_list": VOLUME_FIELD_LIST},
        )
        if not payload.get("results"):
            raise SourceError(self.source_name, f"no volume with id {external_id}")
        return self._parse_detail(payload)
