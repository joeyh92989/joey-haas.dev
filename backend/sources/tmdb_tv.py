"""TMDB TV mapping (#1064): pure parsers over `/search/tv`, `/tv/{id}` and the
season payload, tested against the recorded watching fixtures.

Facts pinned from those fixtures (sources/README.md, "Watching: confirmed"):
- keywords are under `results`, standalone and appended (films use `keywords`);
- `episode_run_time` is empty for every recorded show;
- season 0 (specials) is in `seasons[]` and in TMDB's totals, and is left out of
  every count here.
"""

from __future__ import annotations

from statistics import median

from sources.base import SourceDetail, SourceResult, year_from_date

IMAGE_ROOT = "https://image.tmdb.org/t/p"
POSTER_SIZE = "w342"
THUMBNAIL_SIZE = "w185"
SEARCH_LIMIT = 10

# The detail call: keywords appended, one request.
DETAIL_PARAMS = {"append_to_response": "keywords"}


def _image(path: str | None, size: str) -> str | None:
    return f"{IMAGE_ROOT}/{size}{path}" if path else None


def parse_search(payload: dict) -> list[SourceResult]:
    """Maps a /search/tv body onto picker rows."""
    return [
        SourceResult(
            external_id=str(row["id"]),
            title=row.get("name") or row.get("original_name") or "",
            year=year_from_date(row.get("first_air_date")),
            thumbnail_url=_image(row.get("poster_path"), THUMBNAIL_SIZE),
        )
        for row in payload.get("results", [])[:SEARCH_LIMIT]
    ]


def parse_keywords(payload: dict) -> list[str]:
    """Keyword names from a standalone `/tv/{id}/keywords` body or the
    `keywords` object appended to detail: both nest under `results`."""
    return [e["name"] for e in payload.get("results") or [] if e.get("name")]


def regular_seasons(payload: dict) -> list[dict]:
    """`[{season_number, episode_count}]` for seasons 1 and up, in order."""
    return [
        {"season_number": s["season_number"], "episode_count": s["episode_count"]}
        for s in sorted(payload.get("seasons") or [], key=lambda s: s["season_number"])
        if s.get("season_number", 0) > 0
    ]


def episode_runtime(payload: dict, season: dict | None = None) -> int | None:
    """Minutes per episode: `episode_run_time`, else `last_episode_to_air.runtime`,
    else the median of the given season payload's episode runtimes."""
    for value in payload.get("episode_run_time") or []:
        if value:
            return int(value)
    last = payload.get("last_episode_to_air") or {}
    if last.get("runtime"):
        return int(last["runtime"])
    runtimes = [
        e["runtime"] for e in (season or {}).get("episodes") or [] if e.get("runtime")
    ]
    return round(median(runtimes)) if runtimes else None


def parse_detail(payload: dict, season: dict | None = None) -> SourceDetail:
    """Maps a /tv/{id} body (keywords appended) onto the snapshot. `season` is an
    optional season payload, read only when no other runtime is known."""
    seasons = regular_seasons(payload)
    keywords = parse_keywords(payload.get("keywords") or {})
    creators = [c["name"] for c in payload.get("created_by") or [] if c.get("name")]
    metadata = {
        "genres": [g["name"] for g in payload.get("genres") or []],
        "description": payload.get("overview") or None,
        "community_score": payload.get("vote_average"),
        "community_votes": payload.get("vote_count"),
        "episode_runtime_minutes": episode_runtime(payload, season),
        "original_language": payload.get("original_language"),
        "first_air_date": payload.get("first_air_date") or None,
        "status": payload.get("status"),
        "seasons": seasons,
        "number_of_seasons": len(seasons),
        "number_of_episodes": sum(s["episode_count"] for s in seasons),
    }
    if keywords:
        metadata["keywords"] = keywords
    return SourceDetail(
        external_id=str(payload["id"]),
        title=payload.get("name") or payload.get("original_name") or "",
        year=year_from_date(payload.get("first_air_date")),
        creator=", ".join(creators) or None,
        cover_url=_image(payload.get("poster_path"), POSTER_SIZE),
        source_metadata=metadata,
    )
