"""The week-call probe, offline: fakes, no database, no model."""

import asyncio
import importlib.util
import sys
from datetime import date, timedelta
from pathlib import Path

import closet
from closet import Piece, Request
from llm import Image

SCRIPT = Path(__file__).parent.parent / "scripts" / "closet_week_call_probe.py"
spec = importlib.util.spec_from_file_location("closet_week_call_probe", SCRIPT)
probe = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = probe
spec.loader.exec_module(probe)

START = date(2026, 11, 10)
READ = closet.WeatherRead(66, 78, wet=False, snow=False, forecast=True)


def piece(id: str, category: str, **kw) -> Piece:
    kw.setdefault("name", f"{category} {id}")
    kw.setdefault("warmth", 2)
    kw.setdefault("formality", 2)
    return Piece(id=id, category=category, **kw)


SHARED = [piece("b1", "bottom"), piece("s1", "shoes")]


def day_for(offset: int, tops: list[str], photos: list[str] = ()) -> probe.Day:
    day = START + timedelta(days=offset)
    pieces = [piece(t, "top") for t in tops] + SHARED
    found = closet.candidates(pieces, Request(day, "weekend"), READ)
    thumbs = {p: Image("image/webp", b"x" * 30) for p in photos}
    return probe.Day(day, "weekend", False, found, "mild", thumbs=thumbs)


def week(count: int = 7) -> list[probe.Day]:
    return [
        day_for(i, [f"t{i}a", f"t{i}b", f"t{i}c"], ["b1", f"t{i}a"])
        for i in range(count)
    ]


def numbers(days, id):
    listed, _ = probe._numbering(days)
    return [n for n, (_, p, _) in enumerate(listed) if p.id == id]


def good_answer(days):
    """One outfit per day from the day's own first candidates."""
    listed, maps = probe._numbering(days)
    out = []
    for day, local in zip(days, maps, strict=True):
        own = {v: k for k, v in local.items()}
        picks = [own[i] for i in range(len(local))]
        by_slot = {}
        for week_n in picks:
            slot, _, _ = listed[week_n]
            by_slot.setdefault(slot, week_n)
        out.append(
            {
                "date": day.day.isoformat(),
                "outfits": [{"indices": list(by_slot.values()), "reason": "Works."}],
            }
        )
    return {"days": out}


def test_a_garment_on_three_days_is_numbered_and_sent_once():
    days = [
        day_for(0, ["t0a", "t0b", "t0c"], ["b1", "t0a"]),
        day_for(1, ["t1a", "t1b", "t1c"], ["b1", "t1a"]),
        day_for(2, ["t2a", "t2b", "t2c"], ["b1", "t2a"]),
    ]
    text, images, maps = probe.week_prompt(days)
    assert len(numbers(days, "b1")) == 1
    number = numbers(days, "b1")[0]
    assert all(number in local for local in maps)
    assert text.count(f"\n{number}. bottom:") == 1
    # b1 once, plus one top a day: four photos, not six
    assert len(images) == 4
    assert text.count("[image ") == 4


def test_the_photo_of_each_garment_is_in_the_garment_line():
    days = week(2)
    text, images, _ = probe.week_prompt(days)
    assert "image 1 is garment" in text
    assert "Answer with garment numbers" in text
    assert len(images) == 3  # the shared bottom once, a top a day
    plain, none, _ = probe.week_prompt(days, with_images=False)
    assert none == [] and "[image" not in plain


def test_the_budget_trims_photos_from_the_end():
    days = week(3)
    _, all_images, _ = probe.week_prompt(days)
    # 30-byte photos are 40 bytes of base64 each; room for two
    text, images, _ = probe.week_prompt(days, budget=80)
    assert len(all_images) == 4 and len(images) == 2
    assert "[image 2]" in text and "[image 3]" not in text
    assert "image 1 is garment" in text and "image 3 is garment" not in text


def test_the_schema_is_seven_dated_days_of_the_outfit_item():
    schema = probe.week_schema()
    days = schema["properties"]["days"]
    assert days["minItems"] == days["maxItems"] == 7
    entry = days["items"]
    assert set(entry["required"]) == {"date", "outfits"}
    import closet_rank

    assert entry["properties"]["outfits"] == closet_rank.SCHEMA["properties"]["outfits"]


def test_a_good_week_passes_every_day():
    days = week()
    verdicts = probe.validate_week(good_answer(days), days)
    assert [v["ok"] for v in verdicts] == [True] * 7
    assert verdicts[0]["picks"][0]["pieces"]


def test_a_malformed_day_fails_alone():
    days = week()
    answer = good_answer(days)
    answer["days"][2]["outfits"] = "not a list"
    answer["days"][4]["outfits"] = [{"indices": [999], "reason": "x"}]
    verdicts = probe.validate_week(answer, days)
    assert verdicts[2]["ok"] is False and "not a list" in verdicts[2]["reason"]
    assert verdicts[4]["ok"] is False and verdicts[4]["foreign_indices"] == 1
    assert sum(v["ok"] for v in verdicts) == 5


def test_a_number_from_another_day_is_foreign():
    days = week(2)
    answer = good_answer(days)
    other = answer["days"][1]["outfits"][0]["indices"][0]
    answer["days"][0]["outfits"][0]["indices"].append(other)
    verdicts = probe.validate_week(answer, days)
    # b1 and s1 are shared, so only day 1's own top is foreign to day 0
    assert verdicts[0]["foreign_indices"] == 1
    assert verdicts[0]["ok"]


def test_a_missing_day_counts_as_failed():
    days = week()
    answer = good_answer(days)
    del answer["days"][3]
    verdicts = probe.validate_week(answer, days)
    assert verdicts[3]["ok"] is False
    assert "missing" in verdicts[3]["reason"]
    assert sum(v["ok"] for v in verdicts) == 6


def test_an_answer_without_days_fails_every_day():
    days = week()
    for answer in ({}, None, {"days": "x"}, []):
        verdicts = probe.validate_week(answer, days)
        assert not any(v["ok"] for v in verdicts)
        assert all(v["reason"] for v in verdicts)


def test_the_quota_table_reads_the_constants():
    import llm

    table = probe.quota_table()
    assert table["free_tier_daily_requests"] == llm.FREE_TIER_DAILY_REQUESTS == 20
    names = {c["name"] for c in table["consumers"]}
    assert names == {
        "closet tag queue",
        "closet plan queue",
        "comic tags",
        "intake nightly",
        "Sunday review opinions",
    }
    by_name = {c["name"]: c["per_night"] for c in table["consumers"]}
    assert by_name["comic tags"] == 12
    assert by_name["closet plan queue"] == 4
    assert [m["model"] for m in table["per_model"]] == list(probe.DEFAULT_MODELS)
    for model in table["per_model"]:
        assert model["left_for_week_call"] >= 0


class FakeProvider:
    def __init__(self, answer=None, error=None):
        self.answer, self.error, self.calls = answer, error, []

    async def complete_json(self, prompt, schema, images=None, **kw):
        self.calls.append((len(images or []), kw))
        if self.error:
            raise RuntimeError(self.error)
        return self.answer


def test_measure_runs_each_model_with_photos_and_a_text_control():
    days = week()
    ok = FakeProvider(good_answer(days))
    bad = FakeProvider(error="overloaded")
    report = asyncio.run(
        probe.measure(days, {"flash": ok, "lite": bad}, repeats=2, text_control=True)
    )
    calls = report["calls"]
    assert len(calls) == 8
    first = calls[0]
    assert first["model"] == "flash" and first["mode"] == "photos"
    assert first["days_passing"] == 7 and first["images"] > 0
    assert first["over_120s"] is False
    assert [c["mode"] for c in calls if c["model"] == "flash"] == [
        "photos",
        "photos",
        "text",
        "text",
    ]
    assert all(c["images"] == 0 for c in calls if c["mode"] == "text")
    assert all(not c["ok"] and "overloaded" in c["error"] for c in calls[4:])
    # the ceiling reaches the provider, and a single attempt is made
    assert ok.calls[0][1] == {
        "budget_seconds": probe.CALL_CEILING_SECONDS,
        "final": False,
    }


def test_the_summary_carries_no_garment_names():
    days = week()
    provider = FakeProvider(good_answer(days))
    report = {
        "start": START.isoformat(),
        "week": probe.week_summary(days),
        **asyncio.run(probe.measure(days, {"flash": provider}, 1, True)),
        "quota": probe.quota_table(("flash",)),
    }
    report["side_by_side"] = probe.side_by_side(report["calls"], days)
    assert report["side_by_side"][0]["picks"]["flash"]["outfits"]
    text = "\n".join(probe.summary_lines(report))
    for day in days:
        for _, p in __import__("closet_rank").numbered(day.found):
            assert p.name not in text
    assert "7/7 days pass" in text


def test_the_local_check_refuses_a_remote_host():
    import pytest

    probe._check_local("postgresql+asyncpg://localhost/closet_probe", False)
    with pytest.raises(SystemExit):
        probe._check_local("postgresql://u:p@db.example.com/x", False)
    probe._check_local("postgresql://u:p@db.example.com/x", True)


def test_a_known_nightly_load_gives_left_and_fits():
    import llm

    table = probe.quota_table()
    assert table["variable"] == ["intake nightly"]
    flash, lite = table["per_model"]
    # tag queue (5) on the vision-first model; plan 4 + comics 12 + opinion 1
    # on the text-first one; intake is in neither
    assert llm.VISION_ORDER[0] == flash["model"]
    assert flash["nightly_first_choice"] == 5 and flash["left_for_week_call"] == 15
    assert flash["fits"]["call, one redo, one review, retried"] is True
    assert llm.TEXT_ORDER[0] == lite["model"]
    assert lite["nightly_first_choice"] == 17 and lite["left_for_week_call"] == 3
    assert lite["fits"]["call, one redo and one review"]
    assert not lite["fits"]["call, one redo, one review, retried"]


def test_usage_is_wrapped_once_and_read_per_call():
    class Parsing:
        def _parse(self, payload):
            return {"ok": True}

    provider = Parsing()
    first = probe._watch_usage(provider)
    wrapper = provider._parse
    provider._parse(
        {
            "usageMetadata": {"n": 1},
            "candidates": [{"content": {"parts": [{"text": "ab"}]}}],
        }
    )
    assert first["usage"] == {"n": 1} and first["output_chars"] == 2
    second = probe._watch_usage(provider)
    assert provider._parse is wrapper
    assert second["usage"] is None
    provider._parse({"usageMetadata": {"n": 2}})
    assert second["usage"] == {"n": 2}


def test_the_local_check_reads_query_hosts_and_ipv6():
    import pytest

    probe._check_local("postgresql://u:p@[::1]:5432/closet_probe", False)
    probe._check_local("postgresql:///closet_probe?host=localhost", False)
    with pytest.raises(SystemExit):
        probe._check_local("postgresql:///x?host=db.example.com", False)
    with pytest.raises(SystemExit):
        probe._check_local("postgresql://u:p@db.example.com/x?host=localhost", False)


def test_every_host_given_must_be_local():
    import pytest

    probe._check_local("postgresql://u@localhost/x?host=/var/run/postgresql", False)
    probe._check_local("postgresql:///x?host=localhost,127.0.0.1", False)
    with pytest.raises(SystemExit):
        probe._check_local("postgresql://u@localhost/x?host=db.example.com", False)
    with pytest.raises(SystemExit):
        probe._check_local("postgresql:///x?host=localhost,db.example.com", False)
    probe._check_local("postgresql://u@localhost/x?host=db.example.com", True)
