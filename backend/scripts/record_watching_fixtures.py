"""Records live TMDB responses for the Watching feature as test fixtures.

Run from backend/ in any checkout or worktree:

    ./.venv/bin/python scripts/record_watching_fixtures.py
    ./.venv/bin/python scripts/record_watching_fixtures.py --only 'discover_*'

`--only <fnmatch pattern>` (repeatable) writes, and summarises, only the
matching fixture files; the others are left as they are. The requests are still
made. The exit status is 1 when a pattern wrote nothing.

It uses the adapter's own `TmdbSource._get` (so the throttle and error
handling apply) and writes sorted, indented JSON into
tests/fixtures/watching/:

- provider lists (US movie and TV), a TV detail with appended keywords and
  watch/providers, TV keywords, a season, and a TV search;
- one /discover/tv page per base streaming service, with the provider id
  resolved BY NAME from the freshly fetched US TV provider list;
- one /discover/movie page (Netflix, resolved by name from the US movie list);
  both discover calls use the adapter's query builder (`discover_params`) with
  one provider id each (production ORs a service's ids). The six TV pages other
  than Apple TV's were recorded before #1284, without include_adult, sort_by
  or page;
- /watch/providers answers for three hand-check titles;
- movie and TV detail answers (DETAIL_PARAMS), including, if one can be
  found, a show whose episode_run_time is empty.

The token is TMDB_API_TOKEN from the main checkout's backend/.env (worktrees
have none), read here and never printed; only response bodies are written,
and the summary prints file names and counts only.

Never edit a fixture by hand; re-record instead.
"""

from __future__ import annotations

import argparse
import asyncio
import difflib
import json
import re
import sys
from collections.abc import Sequence
from fnmatch import fnmatch
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "scripts"))

from migrate_neon import main_checkout_env, read_variable  # noqa: E402

from config import Config  # noqa: E402
from sources.tmdb import (  # noqa: E402
    DETAIL_PARAMS,
    TmdbSource,
    discover_params,
)

OUT_DIR = BACKEND / "tests" / "fixtures" / "watching"
VARIABLE = "TMDB_API_TOKEN"
REGION = "US"

# provider_name strings, matched exactly (case-insensitive) against the
# recorded US TV provider list. Ids come from that list, never from here.
SERVICE_NAMES = (
    "Netflix",
    "Max",
    "HBO Max",
    "Disney Plus",
    "Amazon Prime Video",
    "Prime Video",
    "Amazon Prime Video with Ads",
    "Prime Video with Ads",
    "Hulu",
    "Apple TV",
    "Paramount Plus",
    "Peacock",
)

MOVIE_DISCOVER_SERVICE = "Netflix"
TV_SHOW = 100088  # The Last of Us
HAND_CHECK_TITLES = (
    ("tv", 100088, "the_last_of_us"),
    ("tv", 76479, "the_boys"),
    ("tv", 83867, "andor"),
)
MOVIES = (
    (438631, "dune"),
    (27205, "inception"),
    (129, "spirited_away"),
    (603, "the_matrix"),
    (545611, "everything_everywhere_all_at_once"),
)
SHOWS = (
    (100088, "the_last_of_us"),
    (76479, "the_boys"),
    (83867, "andor"),
    (95396, "severance"),
)
CANDIDATE_TV_IDS = (
    1399, 1418, 2316, 1434, 4614, 1668,
    46952, 94997, 1396, 60625, 82856, 71712,
)  # fmt: skip


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


class Writer:
    """Writes the fixtures that match `only` (every one when it is empty)."""

    def __init__(self, only: Sequence[str]) -> None:
        self.only = only
        self.written: list[str] = []

    def __call__(self, name: str, payload: dict, detail: str) -> None:
        if self.only and not any(fnmatch(name, pattern) for pattern in self.only):
            return
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        text = json.dumps(payload, indent=2, sort_keys=True) + "\n"
        (OUT_DIR / name).write_text(text)
        self.written.append(name)
        print(f"{name}: {detail}")

    def unmatched(self) -> list[str]:
        """The patterns no written file matches."""
        return [p for p in self.only if not any(fnmatch(n, p) for n in self.written)]


def region_counts(payload: dict) -> str:
    results = payload.get("results") or {}
    if not isinstance(results, dict):
        return "no results"
    us = results.get(REGION) or {}
    kinds = ", ".join(
        f"{k}={len(v)}" for k, v in sorted(us.items()) if isinstance(v, list)
    )
    return f"{len(results)} regions; US: {kinds or 'none'}"


def resolve_services(provider_list: dict) -> dict[str, tuple[int, str]]:
    """Map each found SERVICE_NAMES entry to (provider_id, provider_name)."""
    providers = provider_list.get("results") or []
    by_name = {str(p["provider_name"]).lower(): p for p in providers}
    found: dict[str, tuple[int, str]] = {}
    for name in SERVICE_NAMES:
        match = by_name.get(name.lower())
        if match:
            found[name] = (match["provider_id"], match["provider_name"])
    for name in SERVICE_NAMES:
        if name in found:
            continue
        near = difflib.get_close_matches(name.lower(), list(by_name), n=5, cutoff=0.5)
        # Some names are aliases (Max / HBO Max): a miss on one is expected.
        print(
            f"WARNING: no provider named {name!r} in the US TV list; "
            f"near matches: {[by_name[n]['provider_name'] for n in near]}"
        )
    return found


async def record(source: TmdbSource, only: Sequence[str] = ()) -> list[str]:
    """Fetches and writes the fixtures; returns the `only` patterns that wrote
    nothing."""
    get = source._get
    write = Writer(only)

    movie_list = await get("/watch/providers/movie", {"watch_region": REGION})
    write(
        "provider_list_movie_us.json",
        movie_list,
        f"{len(movie_list.get('results') or [])} providers",
    )
    tv_list = await get("/watch/providers/tv", {"watch_region": REGION})
    write(
        "provider_list_tv_us.json",
        tv_list,
        f"{len(tv_list.get('results') or [])} providers",
    )

    tv_id = TV_SHOW
    appended = await get(
        f"/tv/{tv_id}",
        {"append_to_response": "keywords,watch/providers"},
    )
    write(
        "tv_detail_appended.json",
        appended,
        f"{appended.get('name')!r}; "
        f"{len((appended.get('keywords') or {}).get('results') or [])} keywords; "
        f"watch/providers {region_counts(appended.get('watch/providers') or {})}",
    )
    keywords = await get(f"/tv/{tv_id}/keywords", {})
    write(
        "tv_keywords.json", keywords, f"{len(keywords.get('results') or [])} keywords"
    )
    season = await get(f"/tv/{tv_id}/season/1", {})
    write("tv_season_1.json", season, f"{len(season.get('episodes') or [])} episodes")
    search = await get("/search/tv", {"query": "The Last of Us"})
    write("tv_search.json", search, f"{len(search.get('results') or [])} results")

    for provider_id, provider_name in resolve_services(tv_list).values():
        page = await get("/discover/tv", discover_params((provider_id,), 1))
        write(
            f"discover_tv_{slug(provider_name)}.json",
            page,
            f"{provider_name!r} resolved by name; {len(page.get('results') or [])} "
            f"results of {page.get('total_results')}",
        )

    movie_ids = {
        str(p["provider_name"]).lower(): p["provider_id"]
        for p in movie_list.get("results") or []
    }
    provider_id = movie_ids.get(MOVIE_DISCOVER_SERVICE.lower())
    if provider_id is None:
        print(
            f"WARNING: no provider named {MOVIE_DISCOVER_SERVICE!r} "
            "in the US movie list"
        )
    else:
        page = await get("/discover/movie", discover_params((provider_id,), 1))
        write(
            f"discover_movie_{slug(MOVIE_DISCOVER_SERVICE)}.json",
            page,
            f"{MOVIE_DISCOVER_SERVICE!r} resolved by name; "
            f"{len(page.get('results') or [])} results of {page.get('total_results')}",
        )

    for kind, external_id, title_slug in HAND_CHECK_TITLES:
        payload = await get(f"/{kind}/{external_id}/watch/providers", {})
        write(f"providers_{title_slug}.json", payload, region_counts(payload))

    for external_id, title_slug in MOVIES:
        payload = await get(f"/movie/{external_id}", DETAIL_PARAMS)
        genres = len(payload.get("genres") or [])
        write(
            f"detail_movie_{title_slug}.json",
            payload,
            f"{payload.get('title')!r}; {genres} genres; "
            f"runtime={payload.get('runtime')}",
        )

    empty_found = False
    for external_id, title_slug in SHOWS:
        payload = await get(f"/tv/{external_id}", DETAIL_PARAMS)
        runtime = payload.get("episode_run_time")
        empty_found = empty_found or runtime == []
        write(
            f"detail_tv_{title_slug}.json",
            payload,
            f"{payload.get('name')!r}; {len(payload.get('genres') or [])} genres; "
            f"episode_run_time={runtime}",
        )

    if empty_found:
        print("Empty episode_run_time: found among the base shows.")
        return write.unmatched()
    for external_id in CANDIDATE_TV_IDS:
        payload = await get(f"/tv/{external_id}", DETAIL_PARAMS)
        if payload.get("episode_run_time") == []:
            write(
                f"detail_tv_empty_runtime_{slug(str(payload.get('name')))}.json",
                payload,
                f"{payload.get('name')!r}; episode_run_time=[]",
            )
            print("Empty episode_run_time: FOUND, recorded.")
            return write.unmatched()
    print("Empty episode_run_time: NOT FOUND among the candidates.")
    return write.unmatched()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Record the Watching fixtures.")
    parser.add_argument(
        "--only",
        action="append",
        default=[],
        metavar="PATTERN",
        help="write only fixture files matching this fnmatch pattern (repeatable)",
    )
    only = parser.parse_args(argv).only
    env_file = main_checkout_env()
    token = read_variable(env_file.read_text(), VARIABLE) if env_file.exists() else None
    if not token:
        print(f"{VARIABLE} is not set in {env_file}", file=sys.stderr)
        return 1
    source = TmdbSource(
        Config(
            google_client_id="x",
            google_client_secret="x",
            session_secret="x",
            admin_email="x@example.com",
            frontend_url="http://localhost:5173",
            database_url="postgresql://x",
            database_url_direct="postgresql://x",
            tmdb_api_token=token,
        )
    )
    try:
        unmatched = asyncio.run(record(source, only))
    except Exception as error:
        print(f"FAILED: {f'{type(error).__name__}: {error}'.replace(token, '***')}")
        return 1
    if unmatched:
        print(f"Nothing written for: {', '.join(unmatched)}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
