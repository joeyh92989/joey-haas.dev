"""TMDB discover mapping (#1068): a pure parser over one `/discover/{movie|tv}`
page, for the weekly streaming pool.

TV is tested against the recorded pages in tests/fixtures/watching/. No movie
discover page was recorded; the film mapping follows TMDB's discover-movie
reference (`title`, `original_title`, `release_date`; the other fields are the
same as TV's) and is tested on the TV page re-keyed that way, so it proves the
mapping, not a recorded film response.
"""

from __future__ import annotations

from dataclasses import dataclass

from sources.base import year_from_date

IMAGE_ROOT = "https://image.tmdb.org/t/p"
POSTER_SIZE = "w342"

# media type -> (title key, original-title key, date key)
_FIELDS = {
    "movie": ("title", "original_title", "release_date"),
    "tv": ("name", "original_name", "first_air_date"),
}


@dataclass(frozen=True)
class DiscoverRow:
    """One title from a discover page."""

    tmdb_id: int
    title: str
    year: int | None
    poster_url: str | None
    vote_average: float | None
    vote_count: int | None
    popularity: float | None
    original_language: str | None
    genre_ids: tuple[int, ...]

    def snapshot(self) -> dict:
        """The fields a pool row starts with, before its detail is fetched."""
        return {
            "title": self.title,
            "year": self.year,
            "poster_url": self.poster_url,
            "vote_average": self.vote_average,
            "vote_count": self.vote_count,
            "popularity": self.popularity,
            "original_language": self.original_language,
            "genre_ids": list(self.genre_ids),
        }


def parse_discover(media_type: str, payload: dict) -> list[DiscoverRow]:
    """The rows of one discover page; a row with no id or no title is skipped."""
    title_key, original_key, date_key = _FIELDS[media_type]
    rows = []
    for row in payload.get("results") or []:
        title = row.get(title_key) or row.get(original_key)
        if not isinstance(row.get("id"), int) or not title:
            continue
        poster = row.get("poster_path")
        rows.append(
            DiscoverRow(
                tmdb_id=row["id"],
                title=title,
                year=year_from_date(row.get(date_key)),
                poster_url=f"{IMAGE_ROOT}/{POSTER_SIZE}{poster}" if poster else None,
                vote_average=row.get("vote_average"),
                vote_count=row.get("vote_count"),
                popularity=row.get("popularity"),
                original_language=row.get("original_language"),
                genre_ids=tuple(row.get("genre_ids") or ()),
            )
        )
    return rows
