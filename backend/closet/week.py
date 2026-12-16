"""The closet's week call: one model request that ranks a whole week.

Where the pure parts of the call live: the prompt (`week_prompt`), the answer's
schema (`week_schema`) and the per-day check of what came back (`validate_week`).
Nothing here touches the database or a model, so each part is tested with fakes
(`tests/test_closet_week_call.py`).

Garments are numbered once across the week and each photo is sent once. The
model answers `{days: [{date, outfits}]}` with the week-wide numbers;
`validate_week` translates them to each day's own numbering and runs
`closet_rank.validate` on the day, so one bad day never discards the others.
Days that did not hold up are reported with a reason, so the caller can store
the valid ones and queue the rest.

Callers: the weekly baseline job (`POST /api/closet/jobs/week`, #560) and the
spike probe `scripts/closet_week_call_probe.py` (#556), which measures the call
on pinned models and keeps its own report code.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from closet import domain as closet
from closet import rank as closet_rank
from llm import Image

WEEK_DAYS = 7
ISO_LEAD = re.compile(r"\d{4}-\d{2}-\d{2}(?!\d)")
ABOUT = {
    "Style": "style_words",
    "Avoid": "dislikes",
    "Colouring": "coloring",
    "Build and fit": "build_fit",
}

WEEK_INSTRUCTIONS = """\
You are dressing one person for a whole week from their own closet. Below are
the person's style notes, then every garment they could wear this week
(numbered once, for the whole week), then each day with its weather, the
occasion, what they turned down, the slots to fill and which garment numbers
fit that day.

For every day listed, choose up to three outfits, best first. Each outfit is
one garment for every slot listed for that day, given as the garments'
numbers; use only numbers listed for that day, and never two for one slot.
Think about colour (with their colouring), proportion (with their build), the
occasion, and the swing between the cold morning and the warmer afternoon.
Spread the week: do not wear the same top, or the same outfit, on two days
close together, and prefer pieces that have rested.

For each outfit write a reason of at most two short sentences in the second
person, about why these pieces work together that day. Do not list the
garments again and do not mention numbers.

When at least three tops fit a day, give each of that day's outfits a
different top. Answer with one entry for each day, in the order given, each
carrying its date as YYYY-MM-DD only (no weekday, no other text).
"""


@dataclass
class Day:
    """One day of the week as the plan path builds it: the rule shortlist
    (`found`) and the thumbnails `shortlist_images` kept, by piece id."""

    day: date
    occasion: str
    bike: bool
    found: closet.Candidates
    weather: str = ""
    turned_down: list[tuple[str, str, str | None]] = field(default_factory=list)
    thumbs: dict[str, Image] = field(default_factory=dict)
    profile: dict[str, Any] = field(default_factory=dict)
    forecast_hours: int = 0  # cached weather hours found for the day
    forecast: bool = False  # False: the month's normals stood in


def _numbering(days: list[Day]) -> tuple[list[tuple[str, closet.Piece, date]], list]:
    """Every garment once across the week, in order of first appearance:
    `[(slot, piece, first day)]` (the position is the week-wide number), and
    per day the map week-wide number -> that day's own number (the one
    `closet_rank.validate` reads)."""
    number: dict[str, int] = {}
    listed: list[tuple[str, closet.Piece, date]] = []
    maps: list[dict[int, int]] = []
    for day in days:
        local: dict[int, int] = {}
        for own, (slot, piece) in enumerate(closet_rank.numbered(day.found)):
            if piece.id not in number:
                number[piece.id] = len(listed)
                listed.append((slot, piece, day.day))
            local[number[piece.id]] = own
        maps.append(local)
    return listed, maps


def _about(profile: dict[str, Any]) -> list[str]:
    lines = []
    for label, key in ABOUT.items():
        value = profile.get(key)
        if isinstance(value, list):
            value = ", ".join(str(v) for v in value if v)
        elif isinstance(value, dict):
            value = ", ".join(f"{k}: {v}" for k, v in value.items() if v)
        if value:
            lines.append(f"{label}: {value}")
    return lines


def week_prompt(
    days: list[Day], with_images: bool = True, budget: int | None = None
) -> tuple[str, list[Image], list[dict[int, int]]]:
    """The week's one prompt, its photos, and the index map.

    Garments are numbered once across the week. A photo is sent once per
    garment: the union of each day's thumbnails (the top of each slot, as
    `shortlist_images` kept them), cut from the end to `IMAGE_BUDGET_BYTES`
    by `within_budget`. The map is, per day, week-wide number -> day number."""
    listed, maps = _numbering(days)
    thumbs: dict[str, Image] = {}
    for day in days:
        for piece_id, image in day.thumbs.items():
            thumbs.setdefault(piece_id, image)
    sized = {
        n: len(thumbs[piece.id].data)
        for n, (_, piece, _) in enumerate(listed)
        if with_images and piece.id in thumbs
    }
    picks = closet_rank.within_budget(
        list(sized), sized, closet_rank.IMAGE_BUDGET_BYTES if budget is None else budget
    )
    position = {n: k for k, n in enumerate(picks, start=1)}
    images = [thumbs[listed[n][1].id] for n in picks]

    lines = [WEEK_INSTRUCTIONS]
    lines.extend(_about(days[0].profile) if days else [])
    if position:
        lines.append(
            "Photos of some garments are attached, in order: "
            + "; ".join(f"image {k} is garment {n}" for n, k in position.items())
            + ". A garment with no image is described by its text alone. "
            "Answer with garment numbers, never image numbers."
        )
    lines.append("Garments:")
    for n, (slot, piece, first) in enumerate(listed):
        line = f"{n}. {slot}: {closet_rank._describe(piece, first)}"
        if n in position:
            line += f" [image {position[n]}]"
        lines.append(line)
    lines.append("Days:")
    for day, local in zip(days, maps, strict=True):
        occasion = day.occasion + (", riding a bike there" if day.bike else "")
        lines.append(f"{day.day.isoformat()} ({day.day:%A}) - {occasion}.")
        if day.weather:
            note = "" if day.forecast else " (normals: no forecast reaches this day)"
            lines.append(f"  Weather: {day.weather}{note}")
        feedback = closet_rank.turned_down_line(day.turned_down)
        if feedback:
            lines.append(f"  {feedback}")
        lines.append("  Slots to fill: " + ", ".join(day.found.slots) + ".")
        by_slot: dict[str, list[int]] = {}
        for n, own in local.items():
            by_slot.setdefault(closet_rank.numbered(day.found)[own][0], []).append(n)
        for slot in day.found.slots:
            lines.append(
                f"  {slot}: " + ", ".join(str(n) for n in by_slot.get(slot, []))
            )
    return "\n".join(lines), images, maps


def week_schema(count: int = WEEK_DAYS) -> dict[str, Any]:
    """`{days: [{date, outfits}] x count}` (a week, or the days not pinned or
    worn), each `outfits` as `closet_rank.SCHEMA`'s."""
    outfits = closet_rank.SCHEMA["properties"]["outfits"]
    entry = {
        "type": "object",
        "properties": {
            # No `pattern`: it goes to Gemini's responseSchema unchanged and a 400
            # there would stop the judgement walk. The instructions pin the date.
            "date": {"type": "string"},
            "outfits": outfits,
        },
        "required": ["date", "outfits"],
        "additionalProperties": False,
    }
    return {
        "type": "object",
        "properties": {
            "days": {
                "type": "array",
                "minItems": count,
                "maxItems": count,
                "items": entry,
            }
        },
        "required": ["days"],
        "additionalProperties": False,
    }


def _entries_by_day(entries: list[Any], days: list[Day]) -> list[Any]:
    """The answer entry for each asked day, None where there is none. An entry
    belongs to a day by its leading ISO date (so `2026-12-04 (Friday)` is
    that day too). Only when the answer has as many entries as days were asked
    does an unmatched day take the entry at its own position, and then only an
    entry no other day claimed by date."""
    by_date: dict[str, int] = {}
    for position, entry in enumerate(entries):
        if isinstance(entry, dict) and isinstance(entry.get("date"), str):
            lead = ISO_LEAD.match(entry["date"].strip())
            if lead:
                by_date.setdefault(lead.group(0), position)
    asked = {day.day.isoformat() for day in days}
    claimed = {position for key, position in by_date.items() if key in asked}
    positional = len(entries) == len(days)
    found: list[Any] = []
    for position, day in enumerate(days):
        at = by_date.get(day.day.isoformat())
        if at is None and positional and position not in claimed:
            at = position
        found.append(None if at is None else entries[at])
    return found


def validate_week(answer: Any, days: list[Day]) -> list[dict[str, Any]]:
    """Each asked day's verdict, in the order asked; one bad day does not
    discard the others. A day is `ok` when at least one of its outfits holds up
    under `closet_rank.validate`, run on the week's numbers translated to the
    day's own. A day the answer lacks, or whose outfits are not a list, is not
    ok and says why in `reason`; an answer with no `days` list fails every day.

    Per day: `date` (ISO), `ok`, `returned` (outfits the model gave), `kept`,
    `foreign_indices` (numbers the day did not list), `reason` (None when
    nothing was wrong), `outfits` (the kept `closet_rank.Outfit`s, to store)
    and `picks` (the same as names and reasons; garment names, so for a report,
    never a summary). Dates in the answer that match no asked day are
    ignored."""
    _, maps = _numbering(days)
    entries = answer.get("days") if isinstance(answer, dict) else None
    matched = _entries_by_day(entries, days) if isinstance(entries, list) else None
    results = []
    for index, (day, local) in enumerate(zip(days, maps, strict=True)):
        verdict: dict[str, Any] = {
            "date": day.day.isoformat(),
            "ok": False,
            "returned": 0,
            "kept": 0,
            "foreign_indices": 0,
            "reason": None,
            "outfits": [],
            "picks": [],
        }
        results.append(verdict)
        if matched is None:
            verdict["reason"] = "the answer has no days list"
            continue
        entry = matched[index]
        if not isinstance(entry, dict):
            verdict["reason"] = "the day is missing from the answer"
            continue
        raw = entry.get("outfits")
        if not isinstance(raw, list):
            verdict["reason"] = "the day's outfits are not a list"
            continue
        verdict["returned"] = len(raw)
        # Week numbers -> the day's own; a number the day did not list stays
        # out of range, so validate drops it and the count says so.
        out_of_range = len(closet_rank.numbered(day.found))
        translated = []
        for outfit in raw:
            if not isinstance(outfit, dict) or not isinstance(
                outfit.get("indices"), list
            ):
                translated.append(outfit)
                continue
            indices = []
            for number in outfit["indices"]:
                if isinstance(number, int) and not isinstance(number, bool):
                    if number in local:
                        indices.append(local[number])
                    else:
                        verdict["foreign_indices"] += 1
                        indices.append(out_of_range)
                else:
                    indices.append(number)
            translated.append({**outfit, "indices": indices})
        kept = closet_rank.validate({"outfits": translated}, day.found)
        verdict["kept"] = len(kept)
        verdict["ok"] = bool(kept)
        verdict["outfits"] = kept
        verdict["picks"] = [
            {
                "pieces": [f"{slot}: {piece.name}" for slot, piece in outfit.pieces],
                "reason": outfit.reason,
            }
            for outfit in kept
        ]
        notes = []
        if not raw:
            notes.append("no outfits")
        elif not kept:
            notes.append("no outfit held up")
        elif len(kept) < len(raw):
            notes.append(f"{len(raw) - len(kept)} of {len(raw)} outfits dropped")
        if verdict["foreign_indices"]:
            notes.append(f"{verdict['foreign_indices']} numbers not listed that day")
        verdict["reason"] = "; ".join(notes) or None
    return results
