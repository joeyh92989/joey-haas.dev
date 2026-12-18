"""Watching -- the streaming services Watching treats as base services.

Ids are TMDB watch-provider ids for region US, read from the recorded provider
lists (tests/fixtures/watching/provider_list_tv_us.json and
provider_list_movie_us.json), which backend/scripts/record_watching_fixtures.py
captures from the live API. tests/test_watching_providers.py checks every entry
against those fixtures, so a wrong id or name fails there.

Disney Plus is 337. The spike read 2706 from a rendered page; it is not a
provider id in the recorded TMDB US lists.
"""

# Left out on purpose: add-on channels sold through another service (for example
# "HBO Max Amazon Channel", 1825) and Prime's free-with-ads listing (613). TMDB
# lists each as its own provider, so a title can show under 1825 or 613 without
# the base service carrying it. Amazon Prime Video with Ads (2100) is a separate
# tier that appears under flatrate next to 9, so it is a base service.
BASE_PROVIDER_IDS: dict[str, int] = {
    "Netflix": 8,
    "Amazon Prime Video": 9,
    "Amazon Prime Video with Ads": 2100,
    "HBO Max": 1899,
    "Disney Plus": 337,
    "Hulu": 15,
    "Apple TV": 350,
}

# The services the weekly pool is built for (#1068): service key (the
# `where_watched` values) -> the base provider ids one discover query ORs
# together. Prime's ad tier is part of Prime's query; each service gets its own
# discover so a title's `services` is known without a detail call.
POOL_SERVICES: dict[str, tuple[int, ...]] = {
    "prime": (
        BASE_PROVIDER_IDS["Amazon Prime Video"],
        BASE_PROVIDER_IDS["Amazon Prime Video with Ads"],
    ),
    "hbo_max": (BASE_PROVIDER_IDS["HBO Max"],),
    "disney_plus": (BASE_PROVIDER_IDS["Disney Plus"],),
}
