"""Measure one week's closet ranking call on a pinned Flash model vs a lite model.

Spike #556. Today the plan queue asks the model once per day. This probe asks
once for the whole week: the rule shortlists for seven days go in one prompt
(each garment numbered once, each photo sent once) and the answer is seven
`{date, outfits}` entries. It runs that call on pinned models (no chain, no
fall-through), several times, with and without photos, and writes one JSON
report: wall time against the 120 s per-call limit and the chain's 150 s
budget, request size, output size and token counts, how many of the seven days
pass `closet.rank.validate`, and each model's picks side by side. It also
computes a quota table from the constants in `llm.py` and the nightly jobs'
defaults, so the week call's requests can be read against what already
spends the free daily quota.

The probe sends to a pinned model with its own 300 s ceiling per call: it sets
`llm.TIMEOUT` and `llm.TOTAL_BUDGET_SECONDS` to 300 inside this process only,
so a call past 120 s is measured, not cut off, and the report flags it.
Nothing in llm.py changes. `usageMetadata` is read by wrapping the provider
instance's `_parse`, which sees the whole response.

It calls real models (free-quota Gemini). It is never imported by the app or
run by the tests, which use fakes against the pure helpers. The report
carries garment names, so it defaults to ~/Developer/closet-seed/ outside the
repo; the printed summary carries none and is safe to paste into the issue.

Run from backend/:

    ./.venv/bin/python scripts/closet_week_call_probe.py \
        --database-url postgresql+asyncpg://localhost/closet_probe
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import os
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from time import monotonic
from typing import Any
from urllib.parse import parse_qs, urlsplit

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))
sys.path.insert(0, str(BACKEND / "scripts"))

import llm  # noqa: E402
from closet import domain as closet  # noqa: E402
from closet import rank as closet_rank  # noqa: E402
from closet.today.base import JOB_DEADLINE_S  # noqa: E402
from closet.week import (  # noqa: E402, F401
    WEEK_DAYS,
    WEEK_INSTRUCTIONS,
    Day,
    _numbering,
    validate_week,
    week_prompt,
    week_schema,
)
from llm import Image  # noqa: E402

DEFAULT_OUT_DIR = Path.home() / "Developer" / "closet-seed"
DEFAULT_MODELS = ("gemini-3.6-flash", "gemini-3.5-flash-lite")
FLAG_KEYS = ("over_120s", "over_chain_150s", "over_first_share", "over_job_deadline")
LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")
CALL_CEILING_SECONDS = 300.0
# The chain's whole-walk budget, read before the probe raises its own.
CHAIN_BUDGET_SECONDS = llm.TOTAL_BUDGET_SECONDS
# llm's own limits, read before the probe overrides TIMEOUT and the budget.
TIMEOUT_SECONDS = llm.TIMEOUT
# What a chain gives its first model: the budget divided by at most
# SHARE_SPREAD models (llm.py `_walk`), so a model answering past this is cut
# off in a chain of three or more.
FIRST_SHARE_SECONDS = CHAIN_BUDGET_SECONDS / llm.SHARE_SPREAD
# The nightly plan step's run deadline: every call in it shares this many
# seconds (closet.today.base.JOB_DEADLINE_S), a call is skipped with under
# MIN_CALL_SECONDS left, and each call is given only what is left.
JOB_DEADLINE_SECONDS = float(JOB_DEADLINE_S)
THINKING_CHOICES = ("MINIMAL", "LOW", "MEDIUM", "HIGH")


def answer_dates(answer: Any) -> list[Any]:
    """The `date` of each entry the answer returned, in order and as returned
    (None for an entry with none). No garment names."""
    entries = answer.get("days") if isinstance(answer, dict) else None
    if not isinstance(entries, list):
        return []
    return [e.get("date") if isinstance(e, dict) else None for e in entries]


def date_format_exact(answer: Any) -> bool:
    """True when the answer returned dates and every one is a bare ISO date,
    so no lenient match was needed."""
    dates = answer_dates(answer)
    return bool(dates) and all(
        isinstance(d, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) for d in dates
    )


def photos_wanted(days: list[Day]) -> int:
    """Garments with a thumbnail across the week (each once), before the
    week's byte budget trims any."""
    return len({piece_id for day in days for piece_id in day.thumbs})


def quota_table(
    models: tuple[str, ...] = DEFAULT_MODELS, rank_images_on: bool = True
) -> dict[str, Any]:
    """Computed from the constants, so it moves when they do: the nightly
    consumers' default requests against the free tier's per-model day, and the
    week call's requests on top.

    Each consumer's requests land on the first model of its order (the walk
    moves on only when that one is used up): calls with photos on
    `VISION_ORDER[0]`, text calls on `TEXT_ORDER[0]`. The closet tag queue and
    the intake reader send photos; the plan queue sends them when
    `rank_images_on` (`closet_settings["rank.images"]`, on since phase 1).
    The intake reader has no fixed budget: it reads while the chain's requests
    left exceed `RESERVE`, so it is `variable`: left out of `fits`, and
    `fits_intake_worst` assumes it spends this model's whole day first (its
    bound, capped at the day's requests)."""
    from closet.wardrobe.base import DEFAULT_PLAN_BUDGET, DEFAULT_TAG_BUDGET
    from comics.routes import TAG_JOB_DEFAULT
    from intake import budget as intake_budget

    quota = llm.FREE_TIER_DAILY_REQUESTS
    text_first, vision_first = llm.TEXT_ORDER[0], llm.VISION_ORDER[0]
    intake_bound = max(0, len(llm.GEMINI_MODELS) * quota - intake_budget.RESERVE)
    consumers = [
        {
            "name": "closet tag queue",
            "per_night": DEFAULT_TAG_BUDGET,
            "first_model": vision_first,
            "variable": False,
            "source": "closet.wardrobe.base.DEFAULT_TAG_BUDGET "
            "(profile tag_budget); photos",
        },
        {
            "name": "closet plan queue",
            "per_night": DEFAULT_PLAN_BUDGET,
            "first_model": vision_first if rank_images_on else text_first,
            "variable": False,
            "source": "closet.wardrobe.base.DEFAULT_PLAN_BUDGET (profile plan_budget); "
            + ("photos (rank.images on)" if rank_images_on else "text"),
        },
        {
            "name": "comic tags",
            "per_night": TAG_JOB_DEFAULT,
            "first_model": text_first,
            "variable": False,
            "source": "comics.routes.TAG_JOB_DEFAULT; text",
        },
        {
            "name": "intake nightly",
            "per_night": intake_bound,
            "first_model": vision_first,
            "variable": True,
            "source": "intake.budget: reads photos while requests left across "
            f"{len(llm.GEMINI_MODELS)} models exceed RESERVE ({intake_budget.RESERVE})"
            "; an upper bound, it spends only when photos wait",
        },
        {
            "name": "Sunday review opinions",
            "per_night": 1,
            "first_model": text_first,
            "variable": False,
            "source": "closet.review_routes: one call a week, counted as 1 on its day",
        },
    ]
    retries = llm.OVERLOAD_RETRIES
    week = {
        "one call": 1,
        "one call and a retry on overload": 1 + retries,
        "call, one redo and one review": 3,
        "call, one redo, one review, retried": 3 * (1 + retries),
    }
    per_model = []
    for model in models:
        mine = [c for c in consumers if c["first_model"] == model]
        nightly = sum(min(c["per_night"], quota) for c in mine if not c["variable"])
        intake = sum(min(c["per_night"], quota) for c in mine if c["variable"])
        worst = min(quota, nightly + (min(intake_bound, quota)))
        per_model.append(
            {
                "model": model,
                "daily_requests": quota,
                "nightly_first_choice": nightly,
                "left_for_week_call": max(0, quota - nightly),
                "intake_lands_here": intake > 0,
                "left_intake_worst": quota - worst,
                "week_call_requests": week,
                "fits": {name: nightly + n <= quota for name, n in week.items()},
                "fits_intake_worst": {
                    name: worst + n <= quota for name, n in week.items()
                },
            }
        )
    return {
        "free_tier_daily_requests": quota,
        "chain_models": len(llm.GEMINI_MODELS),
        "rank_images_on": rank_images_on,
        "consumers": consumers,
        "variable": [c["name"] for c in consumers if c["variable"]],
        "week_call_requests": week,
        "per_model": per_model,
    }


# --- the runner ------------------------------------------------------------


def _bytes(prompt: str, images) -> dict[str, int]:
    return {
        "prompt_bytes": len(prompt.encode()),
        "images": len(images),
        "image_bytes": sum(len(i.data) for i in images),
        "image_bytes_base64": sum(len(base64.b64encode(i.data)) for i in images),
    }


def _watch_usage(provider) -> dict[str, Any]:
    """Records the last response's `usageMetadata` and the answer's text
    length by wrapping this instance's `_parse` (llm.py stays as it is).
    The wrapper is installed once per provider; each call resets the same
    record, so wrappers never nest across repeats."""
    parse = getattr(provider, "_parse", None)
    if parse is None:  # a fake without one: nothing to record
        return {"usage": None, "output_chars": None, "finish_reason": None}
    seen = getattr(parse, "seen", None)
    if seen is None:
        seen = {}

        def parsing(payload: dict) -> dict:
            seen["usage"] = payload.get("usageMetadata")
            try:
                seen["finish_reason"] = payload["candidates"][0].get("finishReason")
                parts = payload["candidates"][0]["content"]["parts"]
                seen["output_chars"] = sum(len(p.get("text", "")) for p in parts)
            except (KeyError, IndexError, TypeError):
                pass
            return parse(payload)

        parsing.seen = seen
        provider._parse = parsing
    seen.update(usage=None, output_chars=None, finish_reason=None)
    return seen


def _seen(seen: dict[str, Any]) -> dict[str, Any]:
    usage = seen["usage"]
    return {
        "usage": usage,
        "output_chars": seen["output_chars"],
        "finish_reason": seen.get("finish_reason"),
        "cached_tokens": (usage or {}).get("cachedContentTokenCount"),
    }


def _flags(seconds: float) -> dict[str, bool]:
    return {
        "over_120s": seconds > TIMEOUT_SECONDS,
        "over_chain_150s": seconds > CHAIN_BUDGET_SECONDS,
        "over_first_share": seconds > FIRST_SHARE_SECONDS,
        "over_job_deadline": seconds > JOB_DEADLINE_SECONDS,
    }


async def call_once(
    provider, prompt: str, schema: dict, images: list[Image], days: list[Day]
) -> dict[str, Any]:
    """One timed call; an error is a result, not an exception."""
    seen = _watch_usage(provider)
    started = monotonic()
    row: dict[str, Any] = _bytes(prompt, images)
    try:
        answer = await provider.complete_json(
            prompt,
            schema,
            images=images or None,
            budget_seconds=CALL_CEILING_SECONDS,
            final=False,
        )
    except Exception as error:  # a refused or timed-out call is a finding
        seconds = round(monotonic() - started, 2)
        row.update(
            seconds=seconds,
            ok=False,
            error=f"{type(error).__name__}: {error}"[:300],
            cut_before_ceiling=seconds < CALL_CEILING_SECONDS - 1,
            **_seen(seen),
            **_flags(seconds),
        )
        return row
    seconds = round(monotonic() - started, 2)
    verdicts = [
        {k: v for k, v in verdict.items() if k != "outfits"}  # objects, not JSON
        for verdict in validate_week(answer, days)
    ]
    row.update(
        seconds=seconds,
        ok=True,
        **_seen(seen),
        answer_dates=answer_dates(answer),
        answer_days_count=len(answer_dates(answer)),
        date_format_exact=date_format_exact(answer),
        answer=answer,  # raw parsed answer: the report only, never printed
        days_passing=sum(1 for v in verdicts if v["ok"]),
        days=verdicts,
        **_flags(seconds),
    )
    return row


async def build_week(session, start: date, count: int = WEEK_DAYS) -> list[Day]:
    """The next `count` days as the plan path builds them (`make_plan`, rule
    picks only), each day's template lead counted as worn by the days after it
    (the week engine's projection). Nothing is stored and no model is called."""
    import weather
    from closet.today.base import WEARS_WINDOW_DAYS
    from closet.today.reading import (
        declined_today,
        effective,
        feedback_in_force,
        load_override,
        load_pieces,
        shortlist_images,
        worn_outfits,
    )
    from closet.wardrobe.profile_rules import load_profile, profile_out

    profile = profile_out(await load_profile(session))
    days: list[Day] = []
    projected: list[closet.ProjectedDay] = []
    for offset in range(count):
        day = start + timedelta(days=offset)
        occasion, bike = effective(profile, await load_override(session, day), day)
        pieces, _rows, _photos = await load_pieces(session, day)
        if projected:
            pieces = closet.with_projection(pieces, projected, day, WEARS_WINDOW_DAYS)
        turned = await feedback_in_force(session, day, occasion)
        request = closet.Request(
            day=day,
            occasion=occasion,
            bike=bike,
            repeat_top_days=profile["repeat_top_days"],
            repeat_outfit_weeks=profile["repeat_outfit_weeks"],
            excluded=frozenset(str(row.garment_id) for row, _ in turned),
        )
        hours = await weather.hours_for_day(session, day)
        read = closet.read_weather(hours, day)
        since = day - timedelta(weeks=request.repeat_outfit_weeks)
        recent = closet.recent_keys(
            await worn_outfits(session, since, day - timedelta(days=1)),
            request,
            projected,
        )
        recent |= await declined_today(session, day, occasion, bike)
        found = closet.candidates(pieces, request, read)
        picks, images = await shortlist_images(session, found)
        listed = closet_rank.numbered(found)
        sentence = closet.read_sentence(read, bike, f"{day:%B}")
        days.append(
            Day(
                day=day,
                occasion=occasion,
                bike=bike,
                found=found,
                weather=(
                    f"morning low {read.low}°F, afternoon high {read.high}°F. "
                    f"{sentence}"
                    if read.forecast
                    else f"no forecast; a typical day is {read.low}°F to {read.high}°F."
                ),
                turned_down=[
                    (row.kind.value, label, row.occasion) for row, label in turned
                ],
                thumbs={
                    listed[i][1].id: image
                    for i, image in zip(picks, images, strict=True)
                },
                profile=profile,
                forecast_hours=len(hours),
                forecast=bool(read.forecast),
            )
        )
        lead = closet.template(found, recent)
        if lead:
            garments = [(slot, piece) for slot, piece in lead[0].pieces]
            projected.append(
                closet.ProjectedDay(
                    day,
                    frozenset(piece.id for _, piece in garments),
                    closet.outfit_key(garments),
                )
            )
    return days


def week_summary(days: list[Day]) -> list[dict[str, Any]]:
    """The week as the report records it: counts only, no garment names."""
    return [
        {
            "date": d.day.isoformat(),
            "occasion": d.occasion,
            "bike": d.bike,
            "candidates": len(closet_rank.numbered(d.found)),
            "photos": len(d.thumbs),
            "forecast_hours": d.forecast_hours,
            "forecast": d.forecast,
        }
        for d in days
    ]


async def measure(
    days: list[Day],
    providers: dict[str, Any],
    repeats: int,
    text_control: bool,
    on_call=None,
) -> dict[str, Any]:
    """The report body: for each model, `repeats` calls with photos and, when
    `text_control`, as many without. `providers` maps a model name to an object
    with `complete_json(prompt, schema, images=, budget_seconds=, final=)`.
    `on_call(calls)` runs after each call (the runner rewrites the report).
    Each call records its `call_order`: they run back to back, so a later call
    may benefit from Gemini's implicit prefix caching (`cached_tokens`)."""
    schema = week_schema()
    photo_prompt, photos, _ = week_prompt(days)
    text_prompt, _, _ = week_prompt(days, with_images=False)
    wanted = photos_wanted(days)
    modes = [("photos", photo_prompt, photos)]
    if text_control:
        modes.append(("text", text_prompt, []))
    calls: list[dict[str, Any]] = []
    for model, provider in providers.items():
        for mode, prompt, images in modes:
            for repeat in range(1, repeats + 1):
                row = await call_once(provider, prompt, schema, images, days)
                calls.append(
                    {
                        "call_order": len(calls) + 1,
                        "model": model,
                        "mode": mode,
                        "repeat": repeat,
                        "thinking_level": llm.THINKING_LEVELS.get(model),
                        "photos_wanted": wanted if mode == "photos" else 0,
                        "photos_trimmed": (wanted - len(images))
                        if mode == "photos"
                        else 0,
                        **row,
                    }
                )
                if on_call is not None:
                    on_call(calls)
    return {"calls": calls, "photos": {"wanted": wanted, "sent": len(photos)}}


def side_by_side(calls: list[dict], days: list[Day]) -> list[dict[str, Any]]:
    """Per day, each model's picks from its first successful call with photos
    (else its first successful call). Names: the report only."""
    chosen: dict[str, dict] = {}
    for call in calls:
        if not call.get("ok"):
            continue
        current = chosen.get(call["model"])
        if current is None or (
            current["mode"] != "photos" and call["mode"] == "photos"
        ):
            chosen[call["model"]] = call
    out = []
    for index, day in enumerate(days):
        out.append(
            {
                "date": day.day.isoformat(),
                "picks": {
                    model: {
                        "mode": call["mode"],
                        "ok": call["days"][index]["ok"],
                        "outfits": call["days"][index]["picks"],
                    }
                    for model, call in chosen.items()
                },
            }
        )
    return out


def summary_lines(report: dict[str, Any]) -> list[str]:
    """What gets printed: numbers and dates, never a garment name."""
    lines = [f"week from {report['start']}: {len(report['week'])} days"]
    lines.append(
        "forecast hours per day: "
        + ", ".join(str(d.get("forecast_hours", "?")) for d in report["week"])
        + " (0 = the month's normals stood in)"
    )
    lines.append(
        "calls ran in the order printed, back to back: later calls may be "
        "faster from implicit prefix caching (see cached tokens)"
    )
    for call in report["calls"]:
        head = (
            f"{call['model']} {call['mode']} #{call['repeat']}: "
            f"{call['seconds']}s, prompt {call['prompt_bytes']} B, "
            f"{call['images']} images ({call['image_bytes_base64']} B base64)"
        )
        flags = [k for k in FLAG_KEYS if call.get(k)]
        head += f", thinking {call.get('thinking_level') or 'default'}"
        if call.get("photos_trimmed"):
            head += f", {call['photos_trimmed']} photos trimmed by the budget"
        if call["ok"]:
            usage = call.get("usage") or {}
            tokens = usage.get("candidatesTokenCount")
            thought = usage.get("thoughtsTokenCount")
            cached = (
                ""
                if call.get("cached_tokens") is None
                else f", {call['cached_tokens']} cached tokens"
            )
            tail = (
                f", out {call.get('output_chars')} chars"
                f"{'' if tokens is None else f', {tokens} tokens'}"
                f"{'' if thought is None else f' (+{thought} thinking)'}"
                f", finish {call.get('finish_reason')}"
                f"{cached}"
                f", {call['days_passing']}/7 days pass"
            )
            reasons = [
                f"{v['date']}: {v['reason']}" for v in call["days"] if v["reason"]
            ]
            if any("missing" in (v["reason"] or "") for v in call["days"]):
                if (
                    len(reasons) == len(call["days"])
                    and len({v["reason"] for v in call["days"]}) == 1
                ):
                    reasons = [f"every day: {call['days'][0]['reason']}"]
                reasons.insert(
                    0,
                    f"answer returned {call.get('answer_days_count')} days, "
                    f"dates: {call.get('answer_dates')} "
                    f"(bare ISO: {call.get('date_format_exact')})",
                )
        else:
            tail = f", FAILED {call['error']}"
            reasons = []
        lines.append(head + tail + (f" [{', '.join(flags)}]" if flags else ""))
        lines.extend(f"    {r}" for r in reasons)
    lines.append("")
    lines.append("quota (requests per model per day):")
    quota = report["quota"]
    lines.append(
        f"  consumers land on the first model of their order; rank.images "
        f"{'on' if quota.get('rank_images_on') else 'off'}. Intake reads photos "
        "while requests left stay above its reserve, so it spends the "
        "vision-first model first: shown as its own worst case below"
    )
    for model in quota["per_model"]:
        lines.append(
            f"  {model['model']}: {model['daily_requests']} a day, nightly first "
            f"choice {model['nightly_first_choice']} (without intake), "
            f"left {model['left_for_week_call']}; "
            f"left in the intake worst case {model['left_intake_worst']}"
        )
        for name, ok in model["fits"].items():
            worst = model["fits_intake_worst"][name]
            lines.append(
                f"    week call {name} ({model['week_call_requests'][name]}): "
                f"without intake {'fits' if ok else 'does not fit'}; "
                f"intake worst case {'fits' if worst else 'does not fit'}"
            )
    lines.append("")
    lines.append("your read, per day (A = first model, B = second, = tie):")
    lines.extend(f"  {d['date']}: [ ]" for d in report["week"])
    return lines


def _hosts(url: str) -> list[str]:
    """Every host the URL may connect to: the authority's, and each `host=`
    query value (libpq and asyncpg let it override, and it may list several,
    comma separated). IPv6 brackets are removed."""
    parts = urlsplit(url)
    found = [parts.hostname or ""]
    for value in parse_qs(parts.query).get("host", []):
        found.extend(value.split(","))
    return [h.strip().strip("[]") for h in found if h.strip()]


def _is_local(host: str) -> bool:
    return host in LOCAL_HOSTS or host.startswith("/")  # a socket directory


def _check_local(url: str, allow_remote: bool) -> None:
    remote = [h for h in _hosts(url) if not _is_local(h)]
    if not allow_remote and remote:
        raise SystemExit(
            f"{remote[0]} is not local; this probe reads a local database "
            "(--allow-remote to override)"
        )


def write_report(path: Path, report: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, indent=1, default=str) + "\n")


async def run(args) -> tuple[Path, dict[str, Any]]:
    from dotenv import load_dotenv
    from migrate_neon import main_checkout_env
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from db import connect_args_for, normalize_async_url

    load_dotenv(main_checkout_env())
    url = normalize_async_url(args.database_url)
    engine = create_async_engine(url, connect_args=connect_args_for(url))
    try:
        async with async_sessionmaker(engine)() as session:
            days = await build_week(session, args.start)
    finally:
        await engine.dispose()
    if not any(closet.template(d.found) for d in days):
        raise SystemExit(
            f"nothing to wear for {args.start} onward in that database: "
            "no active garments (load the closet copy first, see "
            "scripts/README.md)"
        )
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise SystemExit("no GEMINI_API_KEY in backend/.env")
    # The probe's own ceiling: one pinned model, 300 s, this process only.
    llm.TIMEOUT = CALL_CEILING_SECONDS
    llm.TOTAL_BUDGET_SECONDS = CALL_CEILING_SECONDS
    if args.thinking:
        for model in args.models:
            llm.THINKING_LEVELS[model] = args.thinking
    providers = {m: llm.GeminiProvider(key, model=m) for m in args.models}
    out = args.out or DEFAULT_OUT_DIR / f"week-call-report-{date.today()}.json"
    # The quota table first (its imports can fail), then the report is
    # rewritten after every call so a crash keeps what was measured.
    report = {
        "generated": datetime.now().isoformat(timespec="seconds"),
        "start": args.start.isoformat(),
        "models": list(args.models),
        "ceiling_seconds": CALL_CEILING_SECONDS,
        "thinking_override": args.thinking,
        "week": week_summary(days),
        "quota": quota_table(tuple(args.models), args.rank_images_on),
        "calls": [],
    }

    def save(calls: list[dict]) -> None:
        report["calls"] = calls
        report["side_by_side"] = side_by_side(calls, days)
        write_report(out, report)

    save([])
    report.update(
        await measure(
            days, providers, args.repeats, not args.no_text_control, on_call=save
        )
    )
    save(report["calls"])
    return out, report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    parser.add_argument(
        "--database-url",
        default=os.environ.get("PROBE_DATABASE_URL"),
        help="local database with the closet copy (or PROBE_DATABASE_URL)",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=None,
        help="report path (default ~/Developer/closet-seed/"
        "week-call-report-<date>.json)",
    )
    parser.add_argument(
        "--models",
        type=lambda s: [m.strip() for m in s.split(",") if m.strip()],
        default=list(DEFAULT_MODELS),
        help="pinned models, comma separated (default %(default)s)",
    )
    parser.add_argument("--repeats", type=int, default=2, help="calls per model, mode")
    parser.add_argument(
        "--no-text-control",
        action="store_true",
        help="skip the text-only control call per model",
    )
    parser.add_argument(
        "--start",
        type=date.fromisoformat,
        default=date.today() + timedelta(days=1),
        help="first day of the week (default tomorrow)",
    )
    parser.add_argument(
        "--thinking",
        type=str.upper,
        choices=THINKING_CHOICES,
        default=None,
        help="thinking level for the pinned models, this process only "
        "(default: each model's own THINKING_LEVELS entry)",
    )
    parser.add_argument(
        "--rank-images-on",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="count the plan queue's calls as photo calls in the quota table "
        "(closet_settings rank.images; on since phase 1)",
    )
    parser.add_argument("--allow-remote", action="store_true")
    args = parser.parse_args(argv)
    if not args.database_url:
        parser.error("--database-url (or PROBE_DATABASE_URL) is required")
    if args.repeats < 1:
        parser.error("--repeats must be at least 1")
    _check_local(args.database_url, args.allow_remote)
    path, report = asyncio.run(run(args))
    print("\n".join(summary_lines(report)))
    print(f"\nwrote {path} (garment names are in the file, not above)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
