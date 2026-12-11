"""closet_week.py: the week call's prompt, schema and per-day validation (pure)."""

import re
from datetime import date, timedelta

import closet
import closet_rank
from closet import Piece, Request
from closet_week import Day, _numbering, validate_week, week_prompt, week_schema
from llm import Image

START = date(2026, 12, 4)
READ = closet.WeatherRead(66, 78, wet=False, snow=False, forecast=True)


def piece(id: str, category: str) -> Piece:
    return Piece(
        id=id, category=category, name=f"{category} {id}", warmth=2, formality=2
    )


def day_for(offset: int, photos=(), forecast: bool = True) -> Day:
    day = START + timedelta(days=offset)
    pieces = [piece(f"t{offset}{x}", "top") for x in "abc"]
    pieces += [piece("b1", "bottom"), piece("s1", "shoes")]
    found = closet.candidates(pieces, Request(day, "weekend"), READ)
    thumbs = {p: Image("image/webp", b"x" * 30) for p in photos}
    return Day(day, "weekend", False, found, "mild", thumbs=thumbs, forecast=forecast)


def week(count: int = 7) -> list[Day]:
    return [day_for(i, ["b1", f"t{i}a"]) for i in range(count)]


def good_answer(days: list[Day]) -> dict:
    listed, maps = _numbering(days)
    out = []
    for day, local in zip(days, maps, strict=True):
        own = {v: k for k, v in local.items()}
        by_slot: dict[str, int] = {}
        for i in range(len(local)):
            by_slot.setdefault(listed[own[i]][0], own[i])
        out.append(
            {
                "date": day.day.isoformat(),
                "outfits": [{"indices": list(by_slot.values()), "reason": "Works."}],
            }
        )
    return {"days": out}


def test_the_schema_pins_the_date_to_a_bare_iso_date():
    entry = week_schema()["properties"]["days"]["items"]
    pattern = entry["properties"]["date"]["pattern"]
    assert re.fullmatch(pattern, "2026-12-04")
    assert not re.fullmatch(pattern, "2026-12-04 (Friday)")
    assert "YYYY-MM-DD only" in week_prompt([day_for(0)])[0]


def test_each_garments_photo_goes_once_across_the_week():
    days = [day_for(i, ["b1", f"t{i}a"]) for i in range(3)]
    text, images, _ = week_prompt(days)
    assert len(images) == 4  # the shared bottom once, a top a day
    assert text.count("[image ") == 4


def test_a_normals_day_is_labelled_and_a_forecast_day_is_not():
    days = [day_for(0), day_for(1, forecast=False)]
    lines = week_prompt(days)[0].splitlines()
    weather = [line for line in lines if line.startswith("  Weather:")]
    assert "normals" not in weather[0]
    assert "normals" in weather[1]


def test_a_good_week_is_ok_with_outfit_objects_to_store():
    days = week()
    verdicts = validate_week(good_answer(days), days)
    assert [v["ok"] for v in verdicts] == [True] * 7
    assert [v["date"] for v in verdicts] == [d.day.isoformat() for d in days]
    assert all(v["outfits"] and v["reason"] is None for v in verdicts)


def test_a_bad_day_is_rejected_without_dropping_the_others():
    days = week()
    answer = good_answer(days)
    answer["days"][2]["outfits"][0]["indices"] = [999]
    verdicts = validate_week(answer, days)
    assert verdicts[2]["ok"] is False
    assert verdicts[2]["outfits"] == []
    assert verdicts[2]["foreign_indices"] == 1
    assert verdicts[2]["reason"]
    assert sum(v["ok"] for v in verdicts) == 6


def test_a_decorated_date_still_matches_its_day():
    days = week()
    answer = good_answer(days)
    answer["days"][0]["date"] = "2026-12-04 (Friday)"
    verdicts = validate_week(answer, days)
    assert verdicts[0]["ok"] is True
    assert all(v["ok"] for v in verdicts)


def test_matching_is_by_date_not_order():
    days = week()
    answer = good_answer(days)
    answer["days"].reverse()
    assert all(v["ok"] for v in validate_week(answer, days))


def test_a_missing_day_is_reported_and_the_rest_kept():
    days = week()
    answer = good_answer(days)
    del answer["days"][3]
    verdicts = validate_week(answer, days)
    assert verdicts[3]["ok"] is False and "missing" in verdicts[3]["reason"]
    assert sum(v["ok"] for v in verdicts) == 6


def test_an_extra_unknown_date_is_ignored():
    days = week()
    answer = good_answer(days)
    answer["days"].append({"date": "2027-01-01", "outfits": []})
    verdicts = validate_week(answer, days)
    assert len(verdicts) == 7 and all(v["ok"] for v in verdicts)


def test_position_stands_in_only_for_an_exact_count_with_unmatched_dates():
    days = week()
    answer = good_answer(days)
    answer["days"][1]["date"] = "Saturday"
    assert all(v["ok"] for v in validate_week(answer, days))
    answer["days"].append(answer["days"].pop(0))  # reordered and one undated
    verdicts = validate_week(answer, days)
    assert verdicts[1]["ok"] is False  # no entry by date; count equal but slot taken
    answer["days"].append({"date": "2027-01-01", "outfits": []})  # now 8 entries
    answer["days"][0]["date"] = "Saturday"
    assert validate_week(answer, days)[1]["ok"] is False


def test_an_answer_without_days_fails_every_day_with_a_reason():
    days = week()
    for answer in ({}, None, {"days": "x"}, []):
        verdicts = validate_week(answer, days)
        assert not any(v["ok"] for v in verdicts)
        assert all(v["reason"] for v in verdicts)


def test_the_numbering_is_the_probes_and_validate_reads_the_days_own():
    days = week(2)
    listed, maps = _numbering(days)
    assert len({p.id for _, p, _ in listed}) == len(listed)
    assert closet_rank.numbered(days[0].found)
    assert all(len(m) == len(closet_rank.numbered(d.found)) for d, m in zip(days, maps))
