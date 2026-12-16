"""Play Next scoring. Pure: plain dataclasses in, numbers out, no database."""

import random
from datetime import UTC, date, datetime, timedelta

import pytest

from shelf.facets import facets_of
from shelf.picker import (
    MAX_REASONS,
    MOOD_BUCKETS,
    PICKER_WEIGHTS,
    PickerEvent,
    PickerItem,
    PickRequest,
    _common_reasons,
    acquired_dates_informative,
    affinity,
    attribute_table,
    attributes,
    build_taste,
    candidates,
    change_of_pace_reason,
    facet_reason,
    last_finish,
    length_fit,
    quality,
    recommend,
    reference_weights,
    similarity,
    size_band,
    staleness,
    waiting,
)
from taste import leading_facet


def public_reasons(item, profile, today=None, slot=None):
    """A pick's reasons over `profile` alone, composed as public_picks does:
    the common reasons, and Change of pace's against the profile's own last
    finish. It holds the wording of the sentences public_picks publishes."""
    taste = build_taste(profile, today)
    similar_to = (
        similarity(item, taste.references, taste.weights)[1]
        if item.type == "game"
        else None
    )
    leading = leading_facet(item, taste.profile)
    reasons = _common_reasons(item, leading, similar_to, taste, today)
    if slot == "change_of_pace":
        last = last_finish(profile, item.type)
        reasons.insert(0, change_of_pace_reason(item, last) if last else None)
    return tuple(reason for reason in reasons if reason)[:MAX_REASONS]


NOW = datetime(2026, 9, 23, 20, 0, tzinfo=UTC)
TODAY = NOW.date()


def item(id: str, **fields) -> PickerItem:
    base = {
        "id": id,
        "title": id.title(),
        "type": "game",
        "status": "backlog",
        "owned": True,
        "rating": None,
        "favorite": False,
        "pinned": False,
        "external_id": None,
        "year": None,
        "cover_url": None,
        "platform_id": None,
        "platform": None,
        "creator": None,
        "genres": (),
        "themes": (),
        "keywords": (),
        "game_modes": (),
        "player_perspectives": (),
        "similar_games": (),
        "community_score": None,
        "time_to_beat_hours": None,
        "release_date": None,
        "acquired_at": None,
        "started_at": None,
        "finished_at": None,
    }
    merged = {**base, **fields}
    # The engine reads facets from source tags, as to_picker_item builds them;
    # a fixture that names genres, themes or keywords gets the matching tags.
    if "tags" not in fields:
        merged["tags"] = tuple(
            (kind, value)
            for kind in ("genres", "themes", "keywords")
            for value in merged[kind]
        )
        merged.setdefault("source", "igdb")
    return PickerItem(**merged)


def shown(item_id: str, at: datetime) -> PickerEvent:
    return PickerEvent(item_id=item_id, action="shown", created_at=at)


def test_the_default_weights_are_the_spec_s():
    assert PICKER_WEIGHTS == {
        "affinity": 35,
        "similarity": 20,
        "quality": 15,
        "length_fit": 15,
        "waiting": 10,
        "jitter": 5,
    }


# --- reference weights ------------------------------------------------------


def test_base_weights_without_ratings():
    weights = reference_weights(
        [
            item("fav", favorite=True),
            item("done", status="finished"),
            item("quit", status="abandoned"),
            item("fav_done", favorite=True, status="finished"),
            item("waiting"),
        ]
    )
    assert weights == {"fav": 1.0, "done": 0.3, "quit": -0.5, "fav_done": 1.0}


def test_ratings_adjust_around_the_collection_mean():
    # Mean of 6, 8 and 4 is 6.
    weights = reference_weights(
        [
            item("mean", rating=6, status="finished"),
            item("high", rating=8, status="finished"),
            item("low", rating=4, status="abandoned"),
        ]
    )
    assert weights["mean"] == pytest.approx(0.3)
    # (8 - 6) / (10 - 6) = 0.5 on top of 0.3.
    assert weights["high"] == pytest.approx(0.8)
    # (4 - 6) / 6 = -1/3 on top of -0.5.
    assert weights["low"] == pytest.approx(-0.5 - 1 / 3)


def test_a_rated_backlog_game_counts_by_its_rating_alone():
    weights = reference_weights([item("a", rating=9), item("b", rating=5)])
    # Mean 7: a is (9 - 7) / 3 above, b is (5 - 7) / 7 below.
    assert weights["a"] == pytest.approx(2 / 3)
    assert weights["b"] == pytest.approx(-2 / 7)


def test_rating_a_finished_game_never_makes_it_count_for_less_than_0_1():
    weights = reference_weights(
        [item("hated", rating=1, status="finished"), item("loved", rating=10)]
    )
    assert weights["hated"] == pytest.approx(0.1)


def test_a_recent_finish_counts_more_and_fades_by_a_year():
    def weight(days_ago: int | None) -> float:
        finished_at = None if days_ago is None else TODAY - timedelta(days=days_ago)
        game = item("done", status="finished", finished_at=finished_at)
        return reference_weights([game], TODAY)["done"]

    assert weight(0) == pytest.approx(0.6)
    assert weight(30) == pytest.approx(0.45)
    assert weight(365) == pytest.approx(0.3, abs=0.001)
    # No date, or no today, is exactly today's weight.
    assert weight(None) == pytest.approx(0.3)
    finished = item("done", status="finished", finished_at=TODAY)
    assert reference_weights([finished]) == {"done": 0.3}


def test_recency_adds_to_finishes_only():
    weights = reference_weights(
        [
            item("quit", status="abandoned", finished_at=TODAY),
            item("fav", favorite=True, status="finished", finished_at=TODAY),
        ],
        TODAY,
    )
    assert weights["quit"] == pytest.approx(-0.5)
    assert weights["fav"] == pytest.approx(1.3)


def test_a_fresh_finish_lifts_its_genres_but_a_favorite_still_leads():
    def shelf_with(finished_at: date) -> list[PickerItem]:
        return [
            item("xeno", status="finished", genres=("RPG",), finished_at=finished_at),
            item("hades", favorite=True, genres=("Roguelike",)),
        ]

    rpg = item("octo", genres=("RPG",))
    rogue = item("dead", genres=("Roguelike",))
    recent = shelf_with(TODAY - timedelta(days=3))
    old = shelf_with(TODAY - timedelta(days=365))
    recent_table = attribute_table(recent, reference_weights(recent, TODAY))
    old_table = attribute_table(old, reference_weights(old, TODAY))

    assert affinity(rpg, recent_table) > affinity(rpg, old_table)
    assert affinity(rogue, recent_table) > affinity(rpg, recent_table)


# --- attributes and affinity ------------------------------------------------


def test_attributes_include_the_developer():
    game = item(
        "g",
        genres=("Puzzle",),
        themes=("Mystery",),
        keywords=("detective",),
        game_modes=("Single player",),
        player_perspectives=("First person",),
        creator="Mobius Digital",
    )
    assert attributes(game) == {
        ("genre", "Puzzle"),
        ("theme", "Mystery"),
        ("keyword", "detective"),
        ("mode", "Single player"),
        ("perspective", "First person"),
        ("creator", "Mobius Digital"),
    }


def test_the_attribute_table_is_the_mean_weight_of_its_carriers():
    items = [
        item("fav", favorite=True, genres=("Puzzle",)),
        item("done", status="finished", genres=("Puzzle", "Horror")),
    ]
    table = attribute_table(items, reference_weights(items))
    assert table[("genre", "Puzzle")] == pytest.approx(0.65)
    assert table[("genre", "Horror")] == pytest.approx(0.3)


def test_affinity_averages_the_candidate_s_attributes():
    table = {("genre", "Puzzle"): 0.6, ("genre", "Horror"): -0.2}
    # (0.6 + -0.2 + 0 for the unknown) / 3 = 0.1333; 50 + 50 * that.
    candidate = item("c", genres=("Puzzle", "Horror", "Unknown"))
    assert affinity(candidate, table) == pytest.approx(50 + 50 * 0.4 / 3)


def test_affinity_is_neutral_without_attributes_and_clamped():
    assert affinity(item("bare"), {}) == 50
    assert affinity(item("x", genres=("Great",)), {("genre", "Great"): 1.5}) == 100


# --- similarity and quality --------------------------------------------------


def test_similarity_follows_a_link_either_way():
    loved = item("loved", favorite=True, external_id="100", similar_games=("200",))
    forward = item("f", external_id="200")
    backward = item("b", external_id="300", similar_games=("100",))
    weights = reference_weights([loved])

    assert similarity(forward, [loved], weights) == (100.0, loved)
    assert similarity(backward, [loved], weights) == (100.0, loved)
    assert similarity(item("none", external_id="999"), [loved], weights) == (0.0, None)


def test_similarity_to_a_disliked_game_scores_nothing():
    disliked = item("d", status="abandoned", external_id="1", similar_games=("2",))
    candidate = item("c", external_id="2")
    score, _ = similarity(candidate, [disliked], reference_weights([disliked]))
    assert score == 0.0


def test_similarity_names_the_heaviest_reference_whatever_the_row_order():
    """Two favourites both clamp to 100; the heavier still names itself, and
    an exact tie goes to the lower id, in either order."""
    light = item("b-light", favorite=True, external_id="1", similar_games=("9",))
    heavy = item(
        "z-heavy", favorite=True, rating=10, external_id="2", similar_games=("9",)
    )
    twin = item("a-twin", favorite=True, external_id="3", similar_games=("9",))
    # An unlinked low rating pulls the mean down, so the 10 weighs more.
    low = item("low", status="finished", rating=2, external_id="4")
    candidate = item("c", external_id="9")
    refs = [light, heavy, twin]
    weights = reference_weights([*refs, low])
    assert weights[heavy.id] > weights[light.id] == weights[twin.id] >= 1

    assert similarity(candidate, refs, weights) == (100.0, heavy)
    assert similarity(candidate, refs[::-1], weights) == (100.0, heavy)
    without = [light, twin]
    assert similarity(candidate, without, weights)[1] == twin
    assert similarity(candidate, without[::-1], weights)[1] == twin


def test_the_old_affinity_reads_the_first_ten_keywords_only():
    words = tuple(f"k{n}" for n in range(30))
    pairs = attributes(item("many", keywords=words))
    assert {value for kind, value in pairs if kind == "keyword"} == set(words[:10])


def test_a_facet_i_mostly_dislike_names_no_favourite():
    """Engine review, finding 5: a negatively weighted leading facet never
    reads as a recommendation by naming a liked game that carries it."""
    fav = item("fav", favorite=True, rating=10, genres=("Fighting",))
    bad = [
        item(f"bad{n}", status="abandoned", rating=1, genres=("Fighting",))
        for n in range(3)
    ]
    candidate = item("cand", genres=("Fighting",))
    taste = build_taste([fav, *bad], TODAY)
    (leading,) = facets_of(candidate)
    assert taste.profile.weights[leading] < 0
    assert facet_reason(candidate, leading, taste) is None


def test_quality_is_the_community_score_or_neutral():
    assert quality(item("q", community_score=83.4)) == pytest.approx(83.4)
    assert quality(item("q")) == 50


# --- length ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("hours", "size", "expected"),
    [
        (None, "medium", 100),
        (40, "any", 100),
        (3, "short", 100),
        (9, "short", 50),  # halfway from 6 to 12
        (12, "short", 0),
        (10, "medium", 100),
        (4.5, "medium", 50),  # halfway from 3 to 6
        (3, "medium", 0),
        (22.5, "medium", 50),  # halfway from 15 to 30
        (80, "long", 100),  # no upper edge
        (11.25, "long", 50),  # halfway from 7.5 to 15
    ],
)
def test_length_fit(hours, size, expected):
    assert length_fit(item("l", time_to_beat_hours=hours), size) == pytest.approx(
        expected
    )


@pytest.mark.parametrize(
    ("hours", "band"),
    [
        (None, None),
        (0.5, "short"),
        (6, "short"),
        (6.5, "medium"),
        (15, "medium"),
        (15.5, "long"),
        (90, "long"),
    ],
)
def test_size_band(hours, band):
    assert size_band(hours) == band


def test_no_reason_talks_about_evenings_or_length():
    result = recommend(shelf(), [], PickRequest(), NOW, random.Random(1))
    for pick in result.picks:
        for reason in pick.reasons:
            assert "evening" not in reason
            assert "a short one" not in reason
            assert "a long one" not in reason


# --- waiting and staleness --------------------------------------------------


def test_acquired_dates_carry_information_once_they_span_90_days():
    start = date(2026, 1, 1)
    spread_89 = [
        item("a", acquired_at=start),
        item("b", acquired_at=start + timedelta(days=89)),
    ]
    spread_90 = [*spread_89, item("c", acquired_at=start + timedelta(days=90))]
    assert acquired_dates_informative(spread_89) is False
    assert acquired_dates_informative(spread_90) is True


def test_waiting_uses_acquired_dates_when_they_mean_something():
    game = item("w", acquired_at=TODAY - timedelta(days=73))
    assert waiting(game, TODAY, informative=True) == pytest.approx(20)
    playing = item(
        "p",
        status="active",
        acquired_at=TODAY - timedelta(days=365),
        started_at=TODAY - timedelta(days=146),
    )
    assert waiting(playing, TODAY, informative=True) == pytest.approx(40)


def test_waiting_reads_a_replays_own_start():
    replay = item(
        "r",
        status="active",
        acquired_at=TODAY - timedelta(days=365),
        started_at=TODAY - timedelta(days=730),
        run_started_on=TODAY - timedelta(days=73),
    )
    assert waiting(replay, TODAY, informative=True) == pytest.approx(20)


def test_waiting_falls_back_to_release_age():
    game = item(
        "old",
        release_date=TODAY - timedelta(days=1825),
        acquired_at=TODAY,
    )
    assert waiting(game, TODAY, informative=False) == pytest.approx(50)
    assert waiting(item("unknown"), TODAY, informative=False) == 0
    future = item("soon", release_date=TODAY + timedelta(days=30))
    assert waiting(future, TODAY, informative=False) == 0


def test_staleness_counts_distinct_days_not_showings():
    same_day = [shown("g", NOW - timedelta(hours=h)) for h in (1, 2, 3)]
    assert staleness("g", same_day, NOW) == -15

    four_days = [shown("g", NOW - timedelta(days=d)) for d in (1, 2, 3, 4)]
    assert staleness("g", four_days, NOW) == -45

    assert staleness("g", [shown("g", NOW - timedelta(days=15))], NOW) == 0
    assert staleness("other", same_day, NOW) == 0


# --- moods -------------------------------------------------------------------

# The spec's table, verbatim: the strings are IGDB's, copied from the
# collection's own snapshots, and a typo would silently match nothing.
SPEC_BUCKETS = {
    "cozy": {"Simulator", "Kids", "Sandbox", "cute", "animal protagonist"},
    "story": {
        "Visual Novel",
        "Point-and-click",
        "Drama",
        "Mystery",
        "Romance",
        "story rich",
        "story driven",
        "choices matter",
        "multiple endings",
        "emotional",
        "love story",
    },
    "action": {
        "Shooter",
        "Fighting",
        "Hack and slash/Beat 'em up",
        "Racing",
        "fast paced",
        "metroidvania",
        "hand-to-hand combat",
    },
    "creepy": {
        "Horror",
        "Thriller",
        "Survival",
        "psychological horror",
        "survival horror",
        "cosmic horror",
        "zombies",
        "supernatural",
        "dark fantasy",
        "gore",
    },
    "brainy": {
        "Puzzle",
        "Strategy",
        "Turn-based strategy (TBS)",
        "Real Time Strategy (RTS)",
        "Tactical",
        "Card & Board Game",
        "deck-building",
        "roguelike deckbuilder",
        "detective",
        "investigation",
        "murder mystery",
        "block puzzle",
    },
    "chaotic": {
        "Arcade",
        "Party",
        "Comedy",
        "roguelite",
        "roguelike",
        "dark humor",
        "funny",
    },
}


def test_the_mood_buckets_are_the_spec_s_exact_strings():
    assert {
        mood: set(strings) for mood, strings in MOOD_BUCKETS.items()
    } == SPEC_BUCKETS


# --- candidates --------------------------------------------------------------


def _ids(games):
    return {game.id for game in games}


def test_candidates_are_the_owned_backlog_and_games_in_progress():
    items = [
        item("backlog"),
        item("playing", status="active"),
        item("done", status="finished"),
        item("quit", status="abandoned"),
        item("wanted", owned=False),
        item("pinned", pinned=True),
        item("film", type="movie"),
    ]
    assert _ids(candidates(items, [], PickRequest(), NOW)) == {"backlog", "playing"}


def test_never_recent_skips_and_the_exclude_list_remove_games():
    items = [
        item("never"),
        item("skipped"),
        item("old_skip"),
        item("rerolled"),
        item("ok"),
    ]
    events = [
        PickerEvent("never", "never", NOW - timedelta(days=200)),
        PickerEvent("skipped", "skipped", NOW - timedelta(days=6)),
        PickerEvent("old_skip", "skipped", NOW - timedelta(days=8)),
    ]
    request = PickRequest(exclude=("rerolled",))
    assert _ids(candidates(items, events, request, NOW)) == {"old_skip", "ok"}


def test_moods_are_hard_filters_matched_across_genres_themes_and_keywords():
    items = [
        item("puzzle", genres=("Puzzle",)),
        item("horror", themes=("Horror",)),
        item("deck", keywords=("deck-building",)),
        item("racer", genres=("Racing",)),
    ]
    brainy = PickRequest(moods=("brainy",))
    assert _ids(candidates(items, [], brainy, NOW)) == {"puzzle", "deck"}
    # Several moods widen the filter: any of them.
    both = PickRequest(moods=("brainy", "creepy"))
    assert _ids(candidates(items, [], both, NOW)) == {"puzzle", "deck", "horror"}


def test_a_game_without_a_platform_passes_any_platform_filter():
    items = [item("s2", platform_id=508), item("s1", platform_id=130), item("unset")]
    request = PickRequest(platforms=(508,))
    assert _ids(candidates(items, [], request, NOW)) == {"s2", "unset"}


# --- recommend ---------------------------------------------------------------


def shelf() -> list[PickerItem]:
    """A small shelf: a profile of four games and six candidates."""
    return [
        item(
            "hades",
            title="Hades",
            status="finished",
            favorite=True,
            rating=10,
            external_id="100",
            similar_games=("200",),
            genres=("Role-playing (RPG)", "Indie"),
            keywords=("roguelike",),
            themes=("Action",),
        ),
        item(
            "inscryption",
            title="Inscryption",
            status="finished",
            rating=9,
            genres=("Puzzle", "Card & Board Game"),
            keywords=("deck-building",),
            themes=("Horror",),
        ),
        item("fifa", title="FIFA", status="abandoned", rating=2, genres=("Sport",)),
        item("mid", title="Mid", status="finished", rating=6, genres=("Racing",)),
        item(
            "dead_cells",
            title="Dead Cells",
            external_id="200",
            genres=("Indie", "Platform"),
            keywords=("roguelike",),
            time_to_beat_hours=18.0,
            community_score=88.0,
            release_date=date(2018, 8, 7),
        ),
        item(
            "slay",
            title="Slay the Spire",
            genres=("Card & Board Game", "Indie"),
            keywords=("deck-building",),
            time_to_beat_hours=4.0,
            community_score=90.0,
            release_date=date(2019, 1, 23),
        ),
        item(
            "old_puzzle",
            title="Old Puzzle",
            genres=("Puzzle",),
            themes=("Horror",),
            time_to_beat_hours=9.0,
            release_date=date(2003, 5, 1),
        ),
        item(
            "football",
            title="Football",
            genres=("Sport",),
            time_to_beat_hours=3.0,
            release_date=date(2024, 1, 1),
        ),
        item("unknown", title="Unknown", release_date=date(2020, 1, 1)),
        item("ok", title="Ok", genres=("Racing",), release_date=date(2022, 1, 1)),
    ]


def test_recommend_is_deterministic_for_a_seed():
    first = recommend(shelf(), [], PickRequest(), NOW, random.Random(7))
    again = recommend(shelf(), [], PickRequest(), NOW, random.Random(7))
    assert [p.item.id for p in first.picks] == [p.item.id for p in again.picks]


def test_three_picks_best_fit_first_and_no_repeats():
    result = recommend(shelf(), [], PickRequest(), NOW, random.Random(1))

    # No finish on this shelf, so the second pick has no contrast to name and
    # stands unlabelled; Short and sweet is retired.
    assert [pick.slot for pick in result.picks] == [
        "best_fit",
        None,
        "overdue_classic",
    ]
    assert [pick.slot_label for pick in result.picks] == [
        "Best fit",
        None,
        "Overdue classic",
    ]
    assert len({pick.item.id for pick in result.picks}) == 3
    assert result.candidate_count == 6
    # Rated or favourite, not merely finished: Hades, Inscryption, FIFA, Mid.
    assert result.profile_size == 4


def test_best_fit_is_the_game_that_matches_the_profile():
    result = recommend(shelf(), [], PickRequest(), NOW, random.Random(1))
    # Dead Cells shares roguelike and Indie with the favourite, and IGDB lists
    # it beside Hades.
    assert result.picks[0].item.id == "dead_cells"


@pytest.mark.parametrize("seed", range(8))
def test_short_and_sweet_is_retired(seed):
    for shelf_ in (shelf(), pace_shelf(), pace_shelf(finished_days_ago=None)):
        result = recommend(shelf_, [], PickRequest(), NOW, random.Random(seed))
        assert "short_and_sweet" not in {pick.slot for pick in result.picks}


def test_overdue_classic_is_the_oldest_release_among_good_matches():
    result = recommend(shelf(), [], PickRequest(), NOW, random.Random(1))
    third = result.picks[2]
    assert third.item.id == "old_puzzle"
    assert "Out since 2003" in third.reasons


def test_the_third_slot_becomes_waited_longest_once_acquired_dates_spread():
    games = [
        game
        if game.id != "ok"
        else item(
            "ok",
            title="Ok",
            genres=("Puzzle",),
            themes=("Horror",),
            acquired_at=date(2025, 1, 1),
        )
        for game in shelf()
    ]
    games = [
        game
        if game.acquired_at
        else PickerItem(**{**game.__dict__, "acquired_at": date(2026, 9, 1)})
        for game in games
    ]
    third = recommend(games, [], PickRequest(), NOW, random.Random(1)).picks[2]
    assert third.slot == "waited_longest"
    assert third.item.id == "ok"
    assert "On the shelf since January 2025" in third.reasons


def test_a_stalled_game_in_progress_takes_the_third_slot():
    games = [
        *shelf(),
        item(
            "stalled",
            title="Stalled",
            status="active",
            started_at=TODAY - timedelta(days=90),
        ),
    ]
    third = recommend(games, [], PickRequest(), NOW, random.Random(1)).picks[2]
    assert third.slot == "pick_it_back_up"
    assert third.slot_label == "Pick it back up"
    assert any(reason.startswith("Started in June 2026") for reason in third.reasons)


def test_a_fresh_replay_of_an_old_game_is_not_stalled():
    games = [
        *shelf(),
        item(
            "replay",
            title="Replay",
            status="active",
            started_at=TODAY - timedelta(days=700),
            run_started_on=TODAY - timedelta(days=1),
        ),
    ]
    picks = recommend(games, [], PickRequest(), NOW, random.Random(1)).picks
    assert all(pick.slot != "pick_it_back_up" for pick in picks)


def test_a_game_in_progress_recently_shown_is_not_stalled():
    stalled = item("stalled", status="active", started_at=TODAY - timedelta(days=90))
    events = [PickerEvent("stalled", "shown", NOW - timedelta(days=3))]
    third = recommend([*shelf(), stalled], events, PickRequest(), NOW, random.Random(1))
    assert third.picks[2].slot != "pick_it_back_up"


def test_a_paused_game_takes_pick_it_back_up_before_a_stalled_one():
    games = [
        *shelf(),
        item("stalled", status="active", started_at=TODAY - timedelta(days=90)),
        item(
            "light",
            title="Light",
            status="paused",
            paused_on=date(2026, 8, 2),
            journal_minutes=120,
        ),
        item(
            "deep",
            title="Deep",
            status="paused",
            paused_on=date(2026, 8, 10),
            journal_minutes=41 * 60 + 20,
        ),
    ]
    picks = recommend(games, [], PickRequest(), NOW, random.Random(1)).picks
    [back] = [pick for pick in picks if pick.slot == "pick_it_back_up"]
    assert back.item.id == "deep"
    assert back.reasons[0] == "41 h in, paused since August"


def test_a_paused_reason_leaves_out_hours_when_none_are_logged():
    from shelf.picker import paused_reason

    assert paused_reason(item("p", paused_on=date(2025, 12, 1)), TODAY) == (
        "Paused since December 2025"
    )
    assert paused_reason(item("p", journal_minutes=59), TODAY) == "Paused"


def test_paused_games_are_candidates_but_never_references():
    paused = item(
        "paused", status="paused", favorite=True, rating=10, genres=("Platform",)
    )
    assert paused in candidates([paused], [], PickRequest(), NOW)
    assert "paused" not in reference_weights([paused, *shelf()], TODAY)


def test_recency_reads_the_last_finish_not_the_first():
    replayed = item(
        "replayed",
        status="finished",
        finished_at=TODAY - timedelta(days=3),
        genres=("Platform",),
    )
    once = item(
        "once",
        status="finished",
        finished_at=TODAY - timedelta(days=700),
        genres=("Platform",),
    )
    weights = reference_weights([replayed, once], TODAY)
    assert weights["replayed"] > weights["once"]
    last = last_finish([replayed, once])
    assert last is not None and last.id == "replayed"


def test_reasons_name_the_game_they_come_from():
    result = recommend(shelf(), [], PickRequest(), NOW, random.Random(1))
    best = result.picks[0]
    assert "Roguelike, across my shelf: Hades" in best.reasons
    assert "IGDB lists it beside Hades ♥" in best.reasons
    for pick in result.picks:
        assert 1 <= len(pick.reasons) <= 3


def test_the_facet_sentence_names_the_strongest_carriers_first():
    loved = item("loved", title="Loved", favorite=True, genres=("Puzzle",))
    rated = item("rated", title="Rated", rating=9, genres=("Puzzle",))
    disliked = item("dis", title="Disliked", status="abandoned", genres=("Puzzle",))
    third = item("third", title="Third", rating=8, genres=("Puzzle",))
    candidate = item("cand", genres=("Puzzle",))
    shelf_ = [loved, rated, disliked, third, candidate]

    (reason,) = public_reasons(candidate, shelf_, TODAY)

    # Positive weight only, best first, at most two names; no rating, no heart.
    assert reason == "Puzzle, across my shelf: Loved, Rated"


def test_no_candidates_is_an_empty_result_not_an_error():
    result = recommend(shelf(), [], PickRequest(moods=("cozy",)), NOW, random.Random(1))
    assert result.picks == ()
    assert result.candidate_count == 0
    assert result.profile_size == 4


def test_public_reasons_draw_on_the_given_profile_only():
    # "secret" carries a facet Hades does not, so the full profile leads with
    # it and names it; the public profile leaves it out.
    hades = item("hades", favorite=True, genres=("Roguelike", "Indie"))
    secret = item(
        "secret",
        title="Secret Game",
        rating=10,
        status="finished",
        genres=("Roguelike", "Indie"),
        themes=("Fantasy",),
    )
    candidate = item(
        "dead", title="Dead Cells", genres=("Roguelike", "Indie"), themes=("Fantasy",)
    )

    full = public_reasons(candidate, [hades, secret, candidate])
    public = public_reasons(candidate, [hades, candidate])

    assert any("Secret Game" in reason for reason in full)
    assert public == ("Roguelike, across my shelf: Hades",)


def test_public_reasons_leave_out_the_slot_reasons():
    candidate = item(
        "old",
        acquired_at=date(2020, 1, 1),
        started_at=date(2026, 1, 1),
        release_date=date(1998, 11, 21),
        time_to_beat_hours=4.0,
    )

    reasons = public_reasons(candidate, [candidate])

    assert reasons == ()
    assert not any(
        phrase in reason
        for reason in reasons
        for phrase in ("On the shelf since", "Started in", "Out since")
    )


def test_public_reasons_are_first_person_and_capped():
    rated = item(
        "celeste",
        title="Celeste",
        rating=9,
        status="finished",
        external_id="1",
        genres=("Platform",),
        similar_games=("2",),
    )
    candidate = item(
        "sunshine",
        title="Sunshine",
        external_id="2",
        genres=("Platform",),
        time_to_beat_hours=10.0,
    )

    reasons = public_reasons(candidate, [rated, candidate])

    assert "IGDB lists it beside Celeste, which I rated 9" in reasons
    assert len(reasons) <= 3


# --- change of pace and the last finish --------------------------------------


def pace_shelf(finished_days_ago: int | None = 3) -> list[PickerItem]:
    finished_at = (
        None if finished_days_ago is None else TODAY - timedelta(days=finished_days_ago)
    )
    return [
        item(
            "xeno",
            title="Xenoblade Chronicles 3",
            status="finished",
            rating=9,
            genres=("RPG", "Turn-based"),
            time_to_beat_hours=62.0,
            finished_at=finished_at,
        ),
        item("hades", title="Hades", favorite=True, genres=("Roguelike", "Indie")),
        item("octo", title="Octopath", genres=("RPG",), time_to_beat_hours=40.0),
        item("hike", title="Hike", genres=("Adventure",), time_to_beat_hours=3.0),
        item(
            "dead",
            title="Dead Cells",
            genres=("Roguelike", "Indie"),
            time_to_beat_hours=18.0,
        ),
        item("meh", title="Meh", genres=("Sport",), time_to_beat_hours=20.0),
        item(
            "slay",
            title="Slay",
            genres=("Card & Board Game", "Indie"),
            time_to_beat_hours=4.0,
        ),
    ]


def test_the_last_finish_is_the_latest_finished_at():
    games = [
        *pace_shelf(),
        item("older", status="finished", finished_at=TODAY - timedelta(days=90)),
        item("undated", status="finished"),
    ]
    last = last_finish(games)
    assert last is not None and last.id == "xeno"
    assert last_finish([item("undated", status="finished")]) is None


@pytest.mark.parametrize("seed", range(8))
def test_change_of_pace_contrasts_with_the_last_finish_and_still_fits(seed):
    result = recommend(pace_shelf(), [], PickRequest(), NOW, random.Random(seed))
    pace = next(p for p in result.picks if p.slot == "change_of_pace")

    assert pace.slot_label == "Change of pace"
    # Hike and Meh contrast too, but sit below the median affinity.
    assert pace.item.id not in ("hike", "meh", "octo")
    assert change_of_pace_reason(pace.item, pace_shelf()[0]) == pace.reasons[0]


def test_without_a_finish_the_second_pick_stands_unlabelled():
    result = recommend(
        pace_shelf(finished_days_ago=None), [], PickRequest(), NOW, random.Random(1)
    )
    second = result.picks[1]
    assert second.slot is None
    assert second.slot_label is None
    assert second.reasons


def test_change_of_pace_reasons_say_what_differs():
    xeno = pace_shelf()[0]
    by_size = item("s", genres=("RPG",), time_to_beat_hours=3.2)
    by_genre = item("g", genres=("Puzzle",), time_to_beat_hours=70.0)
    same = item("x", genres=("RPG",), time_to_beat_hours=50.0)
    unknown = item("u", genres=("RPG",))

    assert (
        change_of_pace_reason(by_size, xeno)
        == "About 3 h to finish, after 62 h of Xenoblade Chronicles 3"
    )
    assert (
        change_of_pace_reason(by_genre, xeno)
        == "Something different from Xenoblade Chronicles 3: Puzzle, not RPG"
    )
    assert change_of_pace_reason(same, xeno) is None
    assert change_of_pace_reason(unknown, xeno) is None


def test_a_finish_is_named_in_the_facet_sentence_without_its_date():
    # The facet sentence names titles only: never a rating, a date or the
    # play record behind a weight.
    xeno = pace_shelf(1)[0]
    octo = item("octo", genres=("RPG",))

    assert public_reasons(octo, [xeno, octo], TODAY) == (
        "RPG, across my shelf: Xenoblade Chronicles 3",
    )


def test_public_change_of_pace_names_only_a_public_last_finish():
    shelf = pace_shelf()
    slay = next(game for game in shelf if game.id == "slay")
    public = [game for game in shelf if game.id != "xeno"]

    with_finish = public_reasons(slay, shelf, TODAY, slot="change_of_pace")
    without = public_reasons(slay, public, TODAY, slot="change_of_pace")

    assert with_finish[0].startswith("About 4 h to finish, after 62 h of Xenoblade")
    assert not any("Xenoblade" in reason for reason in without)


# --- the engine: diversity, types, staleness in admin -----------------------


def platformer_shelf() -> list[PickerItem]:
    """AC 5, synthetic: a platformer just finished and rated, and a backlog
    heavy with platformers that would otherwise fill all three picks."""
    finished = item(
        "balan",
        title="Balance World",
        status="finished",
        rating=9,
        genres=("Platform",),
        themes=("Fantasy",),
        time_to_beat_hours=12.0,
        finished_at=TODAY - timedelta(days=2),
    )
    loved = [
        item("plat_fav", favorite=True, genres=("Platform",)),
        item("puzzle_fav", favorite=True, genres=("Puzzle",)),
        item("rpg_fav", favorite=True, genres=("Role-playing (RPG)",)),
    ]
    backlog = [
        item(f"plat{n}", genres=("Platform",), community_score=90 - n) for n in range(5)
    ] + [
        item("puzzle", genres=("Puzzle",), community_score=70),
        item("rpg", genres=("Role-playing (RPG)",), community_score=70),
    ]
    return [finished, *loved, *backlog]


@pytest.mark.parametrize("seed", range(8))
def test_one_pick_at_most_echoes_the_last_finish_and_none_share_a_lead(seed):
    shelf_ = platformer_shelf()
    result = recommend(shelf_, [], PickRequest(), NOW, random.Random(seed))
    profile = build_taste(shelf_, TODAY).profile
    last = last_finish(shelf_)
    assert last is not None
    finish_facets = facets_of(last)
    leads = [leading_facet(pick.item, profile) for pick in result.picks]

    assert len(result.picks) == 3
    assert len(set(leads)) == 3
    assert sum(lead in finish_facets for lead in leads) <= 1


def test_diversity_relaxes_when_every_candidate_shares_a_lead():
    games = [item("fav", favorite=True, genres=("Platform",))] + [
        item(f"plat{n}", genres=("Platform",)) for n in range(4)
    ]
    result = recommend(games, [], PickRequest(), NOW, random.Random(1))
    assert len(result.picks) == 3


def comic(id_: str, **fields) -> PickerItem:
    base = {
        "type": "comic",
        "source": "comicvine",
        "tags": (("concepts", "Time Travel"),),
        "issues_owned_count": 10,
        "issues_read": 2,
        "issues_span": 10,
    }
    return item(id_, **{**base, **fields})


def test_admin_type_comic_returns_comic_picks():
    shelf_ = [
        comic("loved", favorite=True, issues_read=10),
        comic("run_a"),
        comic("run_b", issues_read=0),
        comic("done", issues_read=10),
        item("game", genres=("Puzzle",)),
    ]
    result = recommend(shelf_, [], PickRequest(type="comic"), NOW, random.Random(1))

    assert {pick.item.type for pick in result.picks} == {"comic"}
    assert {pick.item.id for pick in result.picks} == {"run_a", "run_b"}


def test_staleness_and_skips_still_apply_in_admin():
    shelf_ = [
        item("fav", favorite=True, genres=("Puzzle",)),
        *(item(n, genres=("Puzzle",), community_score=80) for n in "abcd"),
    ]
    top = recommend(shelf_, [], PickRequest(), NOW, random.Random(1)).picks[0]

    # Shown on four recent days: staleness costs it the top spot.
    stale_events = [shown(top.item.id, NOW - timedelta(days=d)) for d in range(1, 5)]
    stale = recommend(shelf_, stale_events, PickRequest(), NOW, random.Random(1))
    assert stale.picks[0].item.id != top.item.id

    skipped = [PickerEvent(top.item.id, "skipped", NOW - timedelta(days=1))]
    after_skip = recommend(shelf_, skipped, PickRequest(), NOW, random.Random(1))
    assert top.item.id not in {pick.item.id for pick in after_skip.picks}


def test_a_comics_reason_can_name_a_curated_tag():
    """Comic Vine gives a series no genre; its curated tags (tags.py) are
    read as facets, so "Horror, across my shelf" can name a comic."""
    horror = (("curated", "genre/horror"), ("curated", "form/ongoing"))
    loved = comic("loved", title="Hellboy", favorite=True, tags=horror)
    candidate = comic("next", title="B.P.R.D.", tags=horror)
    other = comic("other", title="Saga", tags=(("curated", "genre/sci-fi"),))

    reasons = public_reasons(candidate, [loved, candidate, other])

    assert "Horror, across my shelf: Hellboy" in reasons
