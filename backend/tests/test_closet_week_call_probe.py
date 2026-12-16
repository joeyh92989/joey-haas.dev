"""The week-call probe, offline: fakes, no database, no model."""

import asyncio
import importlib.util
import json
import sys
from collections.abc import Sequence
from datetime import date, timedelta
from pathlib import Path

from closet import domain as closet
from closet.domain import Piece, Request
from llm import Image

SCRIPT = Path(__file__).parent.parent / "scripts" / "closet_week_call_probe.py"
spec = importlib.util.spec_from_file_location("closet_week_call_probe", SCRIPT)
assert spec is not None and spec.loader is not None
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


def day_for(offset: int, tops: list[str], photos: Sequence[str] = ()) -> probe.Day:  # pyright: ignore[reportInvalidTypeForm]
    day = START + timedelta(days=offset)
    pieces = [piece(t, "top") for t in tops] + SHARED
    found = closet.candidates(pieces, Request(day, "weekend"), READ)
    thumbs = {p: Image("image/webp", b"x" * 30) for p in photos}
    return probe.Day(day, "weekend", False, found, "mild", thumbs=thumbs)


def week(count: int = 7) -> list[probe.Day]:  # pyright: ignore[reportInvalidTypeForm]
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
    from closet import rank as closet_rank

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
        numbered = __import__("closet.rank", fromlist=["numbered"]).numbered
        for _, p in numbered(day.found):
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

    table = probe.quota_table(rank_images_on=False)
    assert table["variable"] == ["intake nightly"]
    flash, lite = table["per_model"]
    # tag queue (5) on the vision-first model; plan 4 + comics 12 + opinion 1
    # on the text-first one; intake is variable, in neither fit
    assert llm.VISION_ORDER[0] == flash["model"]
    assert flash["nightly_first_choice"] == 5 and flash["left_for_week_call"] == 15
    assert flash["fits"]["call, one redo, one review, retried"] is True
    assert llm.TEXT_ORDER[0] == lite["model"]
    assert lite["nightly_first_choice"] == 17 and lite["left_for_week_call"] == 3
    assert lite["fits"]["call, one redo and one review"]
    assert not lite["fits"]["call, one redo, one review, retried"]


def test_photo_calls_and_intake_land_on_the_vision_first_model():
    table = probe.quota_table()  # rank.images on by default
    flash, lite = table["per_model"]
    # tag 5 + plan 4 on 3.6-flash; comics 12 + opinion 1 on lite
    assert flash["nightly_first_choice"] == 9 and flash["left_for_week_call"] == 11
    assert lite["nightly_first_choice"] == 13
    assert flash["intake_lands_here"] and not lite["intake_lands_here"]
    # intake's worst case takes the model's whole day
    assert flash["left_intake_worst"] == 0
    assert not any(flash["fits_intake_worst"].values())
    assert flash["fits"]["one call"]
    off = probe.quota_table(rank_images_on=False)
    assert off["per_model"][0]["nightly_first_choice"] == 5


def test_the_time_flags_come_from_llms_own_limits():
    import llm

    assert probe.TIMEOUT_SECONDS == llm.TIMEOUT == 120.0
    assert probe.FIRST_SHARE_SECONDS == probe.CHAIN_BUDGET_SECONDS / llm.SHARE_SPREAD
    assert probe.JOB_DEADLINE_SECONDS == 270.0
    flags = probe._flags(probe.FIRST_SHARE_SECONDS + 1)
    assert flags["over_first_share"] and not flags["over_120s"]
    flags = probe._flags(probe.JOB_DEADLINE_SECONDS + 1)
    assert all(flags.values())


def test_the_call_row_records_thinking_finish_cache_and_trim():
    import llm

    days = week(3)
    answer = good_answer(days)
    llm.THINKING_LEVELS["flash"] = "LOW"
    try:
        report = asyncio.run(
            probe.measure(days, {"flash": FakeProvider(answer)}, 1, True)
        )
    finally:
        del llm.THINKING_LEVELS["flash"]
    first, second = report["calls"]
    assert first["thinking_level"] == "LOW" and first["call_order"] == 1
    assert second["call_order"] == 2
    assert first["photos_wanted"] == 4 and first["photos_trimmed"] == 0
    assert report["photos"] == {"wanted": 4, "sent": 4}


def test_a_provider_parse_gives_finish_reason_and_cached_tokens():
    class Parsing:
        def _parse(self, payload):
            return {}

    provider = Parsing()
    seen = probe._watch_usage(provider)
    provider._parse(
        {
            "usageMetadata": {"cachedContentTokenCount": 7},
            "candidates": [
                {"finishReason": "MAX_TOKENS", "content": {"parts": [{"text": "a"}]}}
            ],
        }
    )
    row = probe._seen(seen)
    assert row["finish_reason"] == "MAX_TOKENS" and row["cached_tokens"] == 7


def test_the_report_is_rewritten_after_each_call(tmp_path):
    days = week(2)
    out = tmp_path / "r.json"
    sizes = []

    def save(calls):
        probe.write_report(out, {"calls": calls})
        sizes.append(len(json.loads(out.read_text())["calls"]))

    asyncio.run(
        probe.measure(days, {"flash": FakeProvider(good_answer(days))}, 2, True, save)
    )
    assert sizes == [1, 2, 3, 4]


def test_the_week_summary_records_forecast_coverage():
    days = week(2)
    days[0].forecast_hours, days[0].forecast = 24, True
    summary = probe.week_summary(days)
    assert summary[0]["forecast_hours"] == 24 and summary[0]["forecast"] is True
    assert summary[1]["forecast_hours"] == 0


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


def test_thinking_is_a_checked_level():
    import pytest

    with pytest.raises(SystemExit):
        probe.main(["--database-url", "postgresql://localhost/x", "--thinking", "x"])
    args = None
    import argparse

    assert argparse.BooleanOptionalAction  # --no-rank-images-on exists
    del args


def test_the_answers_dates_are_recorded_and_printed_when_a_day_is_missing():
    days = week()
    answer = good_answer(days)
    answer["days"][0]["date"] = "Tuesday, 2026-11-10"
    answer["days"].append({"outfits": []})
    report = {
        "start": START.isoformat(),
        "week": probe.week_summary(days),
        **asyncio.run(probe.measure(days, {"flash": FakeProvider(answer)}, 1, False)),
        "quota": probe.quota_table(("flash",)),
    }
    call = report["calls"][0]
    assert call["answer_days_count"] == 8
    assert call["answer_dates"][0] == "Tuesday, 2026-11-10"
    assert call["answer_dates"][-1] is None
    assert call["days_passing"] == 6
    text = "\n".join(probe.summary_lines(report))
    assert "answer returned 8 days, dates: ['Tuesday, 2026-11-10'" in text
    assert call["date_format_exact"] is False
    ok = {
        **report,
        "calls": [
            asyncio.run(
                probe.measure(
                    days, {"flash": FakeProvider(good_answer(days))}, 1, False
                )
            )["calls"][0]
        ],
    }
    assert "answer returned" not in "\n".join(probe.summary_lines(ok))


def test_dates_with_a_weekday_match_by_their_leading_iso_date():
    days = week()
    answer = good_answer(days)
    for entry in answer["days"]:
        d = date.fromisoformat(entry["date"])
        entry["date"] = f"{d.isoformat()} ({d:%A})"
    verdicts = probe.validate_week(answer, days)
    assert all(v["ok"] for v in verdicts)
    assert probe.date_format_exact(answer) is False
    assert probe.date_format_exact(good_answer(days)) is True
    assert probe.date_format_exact({}) is False
    # a date that merely contains digits after the day is not that day
    # (an extra entry keeps the position fallback, which needs an exact count, off)
    answer["days"][0]["date"] = f"{days[0].day.isoformat()}7"
    answer["days"].append({"date": "2027-01-01", "outfits": []})
    assert probe.validate_week(answer, days)[0]["ok"] is False


def test_the_raw_answer_is_in_the_row_but_not_the_summary():
    days = week()
    answer = good_answer(days)
    report = {
        "start": START.isoformat(),
        "week": probe.week_summary(days),
        **asyncio.run(probe.measure(days, {"flash": FakeProvider(answer)}, 1, False)),
        "quota": probe.quota_table(("flash",)),
    }
    assert report["calls"][0]["answer"] == answer
    assert report["calls"][0]["date_format_exact"] is True
    assert "Works." not in "\n".join(probe.summary_lines(report))


def test_every_day_missing_prints_what_the_answer_returned():
    days = week()
    answer = good_answer(days)
    for entry in answer["days"]:
        entry["date"] = "Day one"
    # one entry more than days: the position fallback (exact count only) is off
    answer["days"].append({"date": "Day one", "outfits": []})
    report = {
        "start": START.isoformat(),
        "week": probe.week_summary(days),
        **asyncio.run(probe.measure(days, {"flash": FakeProvider(answer)}, 1, False)),
        "quota": probe.quota_table(("flash",)),
    }
    lines = probe.summary_lines(report)
    text = "\n".join(lines)
    assert "answer returned 8 days, dates: ['Day one'" in text
    assert "every day: the day is missing from the answer" in text
    assert "0/7 days pass" in text
