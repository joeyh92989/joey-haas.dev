"""Records live TMDB responses for the Watching feature as test fixtures.

Run from backend/ in any checkout or worktree:

    ./.venv/bin/python scripts/record_watching_fixtures.py

It uses the adapter's own `TmdbSource._get` (so the throttle and error
handling apply) and writes sorted, indented JSON into
tests/fixtures/watching/:

- provider lists (US movie and TV), a TV detail with appended keywords and
  watch/providers, TV keywords, a season, and a TV search;
- one /discover/tv page per base streaming service, with the provider id
  resolved BY NAME from the freshly fetched US TV provider list;
- /watch/providers answers for three hand-check titles;
- movie and TV detail answers (DETAIL_PARAMS), including, if one can be
  found, a show whose episode_run_time is empty.

The token is TMDB_API_TOKEN from the main checkout's backend/.env (worktrees
have none), read here and never printed; only response bodies are written,
and the summary prints file names and counts only.

Never edit a fixture by hand; re-record instead.
"""

from __future__ import annotations

import asyncio
import difflib
import json
import re
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "scripts"))

from migrate_neon import main_checkout_env, read_variable  # noqa: E402

from config import Config  # noqa: E402
from sources.tmdb import DETAIL_PARAMS, TmdbSource  # noqa: E402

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
    "Apple TV Plus",
    "Apple TV+",
    "Paramount Plus",
    "Peacock",
)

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


def write(name: str, payload: dict, detail: str) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / name).write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n")
    print(f"{name}: {detail}")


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


async def record(source: TmdbSource) -> None:
    get = source._get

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
        page = await get(
            "/discover/tv",
            {
                "watch_region": REGION,
                "with_watch_providers": provider_id,
                "with_watch_monetization_types": "flatrate",
            },
        )
        write(
            f"discover_tv_{slug(provider_name)}.json",
            page,
            f"{provider_name!r} resolved by name; {len(page.get('results') or [])} "
            f"results of {page.get('total_results')}",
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
        return
    for external_id in CANDIDATE_TV_IDS:
        payload = await get(f"/tv/{external_id}", DETAIL_PARAMS)
        if payload.get("episode_run_time") == []:
            write(
                f"detail_tv_empty_runtime_{slug(str(payload.get('name')))}.json",
                payload,
                f"{payload.get('name')!r}; episode_run_time=[]",
            )
            print("Empty episode_run_time: FOUND, recorded.")
            return
    print("Empty episode_run_time: NOT FOUND among the candidates.")


def main() -> int:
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
        asyncio.run(record(source))
    except Exception as error:
        print(f"FAILED: {f'{type(error).__name__}: {error}'.replace(token, '***')}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
