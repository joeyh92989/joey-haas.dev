"""Review's routes: closet/review_routes.py over the database, with a fake model."""

import asyncio
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import event, func, select
from starlette.middleware.sessions import SessionMiddleware

from closet import review_routes as closet_review_routes
from closet.review_routes import ReviewDeps, install
from closet.today.reading import load_pieces
from llm import LLMError, LLMProvider, _quota_message
from models import (
    ClosetProfile,
    ClosetSetting,
    Garment,
    GarmentCategory,
    GarmentDecision,
    GarmentImage,
    GarmentOutcome,
    GarmentProduct,
    GarmentStatus,
    Wear,
)

pytestmark = pytest.mark.asyncio

DAY = date(2026, 11, 10)  # the autumn turn (25 October) is in force
SUMMER = [5, 6, 7, 8, 9]


class FakeProvider:
    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls: list[str] = []

    async def complete_json(
        self, prompt, schema, images=None, budget_seconds=None, trace=None
    ) -> Any:
        self.calls.append(prompt)
        item = self.answers.pop(0) if self.answers else None
        if isinstance(item, Exception):
            raise item
        if callable(item):
            return item(prompt)
        return item


@asynccontextmanager
async def client_for(factory, provider=None, signed_in=True, no_model=False, day=DAY):
    def build_provider() -> LLMProvider:
        assert provider is not None
        return provider

    app = FastAPI()
    app.state.session_factory = factory
    install(
        app,
        ReviewDeps(
            provider_factory=None if no_model else build_provider,
            today=lambda: day,
        ),
    )
    if signed_in:

        @app.middleware("http")
        async def _sign_in(request, call_next):
            request.session["user"] = {"sub": "1", "email": "admin@example.com"}
            return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client


def daily_quota() -> LLMError:
    body = {
        "error": {
            "details": [
                {
                    "violations": [
                        {"quotaId": "GenerateRequestsPerDayPerProjectPerModel"}
                    ]
                }
            ]
        }
    }
    return LLMError(_quota_message(body, 3))


# name, category, wears in the last year, extra fields
CLOSET = [
    ("never worn", "top", 0, {}),
    ("linen shirt", "top", 12, {"seasons": SUMMER}),
    ("shorts", "bottom", 10, {"seasons": SUMMER}),
    ("oxford", "top", 12, {}),
    ("tee", "top", 12, {}),
    ("chinos", "bottom", 10, {}),
]


async def seed(factory, closet=CLOSET) -> dict[str, str]:
    ids = {}
    async with factory() as session:
        for name, category, wears, extra in closet:
            row = Garment(
                name=name,
                category=GarmentCategory(category),
                formality=3,
                seasons=extra.get("seasons", []),
                status=extra.get("status", GarmentStatus.ACTIVE),
                back_on=extra.get("back_on"),
                acquired_on=date(2025, 1, 1),
                tag_attempts=0,
            )
            session.add(row)
            await session.flush()
            for n in range(wears):
                session.add(
                    Wear(garment_id=row.id, worn_on=DAY - timedelta(days=n * 7 + 1))
                )
            ids[name] = str(row.id)
        await session.commit()
    return ids


async def statuses(factory) -> dict[str, tuple[str, date | None]]:
    async with factory() as session:
        rows = (await session.scalars(select(Garment))).all()
        return {row.name: (row.status.value, row.back_on) for row in rows}


async def decisions(factory) -> list[tuple[str, str]]:
    async with factory() as session:
        rows = (
            await session.execute(
                select(Garment.name, GarmentDecision.outcome).join(
                    Garment, Garment.id == GarmentDecision.garment_id
                )
            )
        ).all()
        return sorted((name, outcome.value) for name, outcome in rows)


def deck_names(body) -> list[str]:
    return [card["garment"]["name"] for card in body["deck"]]


async def test_routes_are_401_signed_out(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get("/api/closet/review")).status_code == 401
        assert (await client.post("/api/closet/jobs/opinion")).status_code == 401
        assert (await client.post("/api/closet/pack-all")).status_code == 401


async def test_review_lists_the_deck_tiles_and_banner(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/review")).json()
    assert deck_names(body) == ["never worn", "linen shirt", "shorts"]
    first = body["deck"][0]
    assert first["suggested"] == "sell"
    assert first["flags"][0]["kind"] == "unworn"
    assert first["opinion"] is None
    assert body["deck"][1]["suggested"] == "pack"
    assert body["deck"][1]["back_on"] == "2027-05-01"
    assert body["banner"] == {
        "turn": "autumn",
        "turn_on": "2026-10-25",
        "season": "summer",
        "count": 2,
        "until": "May",
    }
    assert body["tiles"] == {
        "active": 6,
        "worn_30": 5,
        "flagged": 3,
        "gone_this_year": 0,
    }
    assert body["next_turn"] == "late April"
    assert body["sizes"] == {}


async def test_dismissing_the_turn_closes_its_banner_and_flags(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        assert (await client.post("/api/closet/review/dismiss")).status_code == 200
        body = (await client.get("/api/closet/review")).json()
    assert body["banner"] is None
    assert body["turn"]["open"] is False
    assert deck_names(body) == ["never worn"]


async def test_each_outcome_writes_its_decision_and_status(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        for name, outcome in (
            ("oxford", "keep"),
            ("never worn", "sell"),
            ("tee", "donate"),
        ):
            response = await client.post(
                f"/api/closet/garments/{ids[name]}/decision", json={"outcome": outcome}
            )
            assert response.status_code == 200, response.text
        packed = await client.post(
            f"/api/closet/garments/{ids['linen shirt']}/decision",
            json={"outcome": "pack", "back_on": "2027-06-15"},
        )
        assert packed.status_code == 200
        sold = await client.post(f"/api/closet/garments/{ids['never worn']}/sold")
        assert sold.status_code == 200
        again = await client.post(
            f"/api/closet/garments/{ids['tee']}/decision", json={"outcome": "keep"}
        )
        assert again.status_code == 409
        body = (await client.get("/api/closet/review")).json()
    found = await statuses(sessionmaker_for_test)
    assert found["oxford"] == ("active", None)
    assert found["never worn"] == ("gone", None)
    assert found["tee"] == ("gone", None)
    assert found["linen shirt"] == ("packed", date(2027, 6, 1))
    assert await decisions(sessionmaker_for_test) == [
        ("linen shirt", "packed"),
        ("never worn", "listed"),
        ("never worn", "sold"),
        ("oxford", "kept"),
        ("tee", "donated"),
    ]
    assert body["tiles"]["gone_this_year"] == 2
    assert deck_names(body) == ["shorts"]


async def test_a_kept_piece_stays_out_until_the_next_turn(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            f"/api/closet/garments/{ids['never worn']}/decision",
            json={"outcome": "keep"},
        )
        now = (await client.get("/api/closet/review")).json()
    async with client_for(sessionmaker_for_test, day=date(2027, 4, 26)) as client:
        later = (await client.get("/api/closet/review")).json()
    assert "never worn" not in deck_names(now)
    assert "never worn" in deck_names(later)


async def test_pack_away_refuses_a_month_already_here(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            f"/api/closet/garments/{ids['shorts']}/decision",
            json={"outcome": "pack", "back_on": "2026-11-01"},
        )
    assert response.status_code == 422


async def test_a_packed_garment_leaves_today(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            f"/api/closet/garments/{ids['shorts']}/decision", json={"outcome": "pack"}
        )
    async with sessionmaker_for_test() as session:
        pieces, _, _ = await load_pieces(session, DAY)
    assert "shorts" not in {p.name for p in pieces}
    assert (await statuses(sessionmaker_for_test))["shorts"] == (
        "packed",
        date(2027, 5, 1),
    )


async def test_pack_all_then_undo_restores_exactly(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    before = await statuses(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        packed = (await client.post("/api/closet/pack-all")).json()
        middle = await statuses(sessionmaker_for_test)
        assert len(packed["ids"]) == 2
        assert middle["linen shirt"] == ("packed", date(2027, 5, 1))
        assert middle["shorts"] == ("packed", date(2027, 5, 1))
        undone = await client.post("/api/closet/undo", json={"token": packed["undo"]})
        assert undone.status_code == 200
        twice = await client.post("/api/closet/undo", json={"token": packed["undo"]})
        assert twice.status_code == 409
    assert await statuses(sessionmaker_for_test) == before
    assert await decisions(sessionmaker_for_test) == []


async def test_undo_takes_only_the_latest_token(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        first = (
            await client.post(
                f"/api/closet/garments/{ids['tee']}/decision",
                json={"outcome": "donate"},
            )
        ).json()
        await client.post(
            f"/api/closet/garments/{ids['oxford']}/decision", json={"outcome": "donate"}
        )
        stale = await client.post("/api/closet/undo", json={"token": first["undo"]})
    assert stale.status_code == 409


async def test_unpack_all_brings_back_what_is_due(sessionmaker_for_test):
    closet = [
        (
            "due coat",
            "outer",
            3,
            {"status": GarmentStatus.PACKED, "back_on": date(2026, 11, 1)},
        ),
        (
            "later coat",
            "outer",
            3,
            {"status": GarmentStatus.PACKED, "back_on": date(2027, 1, 1)},
        ),
    ]
    await seed(sessionmaker_for_test, closet)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/review")).json()
        assert [g["name"] for g in body["due_back"]] == ["due coat"]
        unpacked = (await client.post("/api/closet/unpack-all")).json()
        after = await statuses(sessionmaker_for_test)
        await client.post("/api/closet/undo", json={"token": unpacked["undo"]})
    assert after["due coat"] == ("active", None)
    assert after["later coat"] == ("packed", date(2027, 1, 1))
    assert (await statuses(sessionmaker_for_test))["due coat"] == (
        "packed",
        date(2026, 11, 1),
    )


def opinion_for(*names_and_text):
    def answer(prompt):
        index = {}
        for line in prompt.split("Flagged pieces:\n", 1)[1].splitlines():
            number, rest = line.split(". ", 1)
            index[rest.split(" (", 1)[0]] = int(number)
        return {
            "opinions": [
                {"index": index[name], "opinion": text} for name, text in names_and_text
            ]
        }

    return answer


async def setting(factory, key):
    async with factory() as session:
        row = await session.get(ClosetSetting, key)
        return row.value if row else None


async def test_opinion_job_sends_only_flagged_pieces(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    provider = FakeProvider(
        opinion_for(("never worn", "Too loud for your quiet palette."))
    )
    async with client_for(sessionmaker_for_test, provider) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
        body = (await client.get("/api/closet/review")).json()
    prompt = provider.calls[0]
    flagged = prompt.split("Flagged pieces:\n", 1)[1]
    assert "never worn" in flagged and "oxford" not in flagged
    assert run["state"] == "ok" and run["opinions"] == 1 and run["flagged"] == 3
    assert body["deck"][0]["opinion"] == "Too loud for your quiet palette."
    assert body["opinion_batch_on"] == DAY.isoformat()
    stored = await setting(sessionmaker_for_test, "opinion.last_run")
    assert stored is not None
    assert stored["state"] == "ok"


async def test_opinion_failure_keeps_the_last_batch_and_the_deck(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    good = FakeProvider(opinion_for(("never worn", "Not your colours.")))
    async with client_for(sessionmaker_for_test, good) as client:
        await client.post("/api/closet/jobs/opinion")
    async with client_for(sessionmaker_for_test, FakeProvider(daily_quota())) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
        body = (await client.get("/api/closet/review")).json()
    assert run["state"] == "skipped" and run["ok"] is True
    assert "used up" in run["note"]
    assert deck_names(body) == ["never worn", "linen shirt", "shorts"]
    assert body["deck"][0]["opinion"] == "Not your colours."
    async with client_for(sessionmaker_for_test, FakeProvider({"bad": 1})) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
    assert run["state"] == "skipped"
    async with client_for(sessionmaker_for_test, no_model=True) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
    assert run["state"] == "skipped" and run["note"] == "No model is configured"


async def test_opinion_on_an_empty_deck_asks_nothing(sessionmaker_for_test):
    await seed(
        sessionmaker_for_test, [("tee", "top", 12, {}), ("oxford", "top", 12, {})]
    )
    provider = FakeProvider()
    async with client_for(sessionmaker_for_test, provider) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
        body = (await client.get("/api/closet/review")).json()
    assert run["state"] == "empty" and provider.calls == []
    assert body["deck"] == [] and body["next_turn"] == "late April"


async def test_unknown_garment_is_404(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        response = await client.post(
            f"/api/closet/garments/{uuid.uuid4()}/decision", json={"outcome": "keep"}
        )
    assert response.status_code == 404


async def test_decisions_count_one_row_each(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            f"/api/closet/garments/{ids['tee']}/decision", json={"outcome": "keep"}
        )
    async with sessionmaker_for_test() as session:
        assert await session.scalar(select(func.count(GarmentDecision.id))) == 1
        outcome = await session.scalar(select(GarmentDecision.outcome))
    assert outcome == GarmentOutcome.KEPT


async def test_a_kept_out_of_season_piece_leaves_the_banner_and_pack_all(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        kept = await client.post(
            f"/api/closet/garments/{ids['linen shirt']}/decision",
            json={"outcome": "keep"},
        )
        assert kept.status_code == 200
        body = (await client.get("/api/closet/review")).json()
        packed = (await client.post("/api/closet/pack-all")).json()
    assert body["banner"]["count"] == 1
    assert packed["ids"] == [ids["shorts"]]
    found = await statuses(sessionmaker_for_test)
    assert found["linen shirt"] == ("active", None)
    assert found["shorts"] == ("packed", date(2027, 5, 1))


async def test_two_decisions_at_once_write_one(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        answers = await asyncio.gather(
            *(
                client.post(
                    f"/api/closet/garments/{ids['tee']}/decision",
                    json={"outcome": outcome},
                )
                for outcome in ("donate", "sell")
            )
        )
    assert sorted(a.status_code for a in answers) == [200, 409]
    async with sessionmaker_for_test() as session:
        assert await session.scalar(select(func.count(GarmentDecision.id))) == 1


async def test_an_empty_pack_all_keeps_the_last_undo(sessionmaker_for_test):
    ids = await seed(
        sessionmaker_for_test, [("tee", "top", 12, {}), ("oxford", "top", 12, {})]
    )
    async with client_for(sessionmaker_for_test) as client:
        donated = (
            await client.post(
                f"/api/closet/garments/{ids['tee']}/decision",
                json={"outcome": "donate"},
            )
        ).json()
        packed = (await client.post("/api/closet/pack-all")).json()
        unpacked = (await client.post("/api/closet/unpack-all")).json()
        undone = await client.post("/api/closet/undo", json={"token": donated["undo"]})
    assert packed == {"ids": [], "undo": None}
    assert unpacked == {"ids": [], "undo": None}
    assert undone.status_code == 200
    assert (await statuses(sessionmaker_for_test))["tee"] == ("active", None)


async def test_undo_leaves_a_garment_changed_since(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        packed = (await client.post("/api/closet/pack-all")).json()
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, uuid.UUID(ids["shorts"]))
            row.status = GarmentStatus.ACTIVE
            row.back_on = None
            await session.commit()
        undone = (
            await client.post("/api/closet/undo", json={"token": packed["undo"]})
        ).json()
    assert undone == {"ids": [ids["linen shirt"]], "skipped": 1}
    found = await statuses(sessionmaker_for_test)
    assert found["linen shirt"] == ("active", None)
    assert found["shorts"] == ("active", None)
    # The hand-edited piece keeps its decision; the undone one loses it.
    assert await decisions(sessionmaker_for_test) == [("shorts", "packed")]


async def test_mark_sold_then_undo_puts_it_back_listed(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            f"/api/closet/garments/{ids['never worn']}/decision",
            json={"outcome": "sell"},
        )
        sold = (
            await client.post(f"/api/closet/garments/{ids['never worn']}/sold")
        ).json()
        assert (await statuses(sessionmaker_for_test))["never worn"] == ("gone", None)
        undone = await client.post("/api/closet/undo", json={"token": sold["undo"]})
        again = await client.post(f"/api/closet/garments/{ids['tee']}/sold")
    assert undone.status_code == 200
    assert again.status_code == 409
    assert (await statuses(sessionmaker_for_test))["never worn"] == ("listed", None)
    assert await decisions(sessionmaker_for_test) == [("never worn", "listed")]


async def test_a_decided_piece_leaves_today(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        for name, outcome in (("tee", "donate"), ("oxford", "sell")):
            await client.post(
                f"/api/closet/garments/{ids[name]}/decision", json={"outcome": outcome}
            )
    async with sessionmaker_for_test() as session:
        pieces, _, _ = await load_pieces(session, DAY)
    names = {p.name for p in pieces}
    assert "tee" not in names and "oxford" not in names and "chinos" in names


async def test_pack_away_without_a_category_needs_a_month(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        row = Garment(
            name=None,
            category=None,
            seasons=[],
            status=GarmentStatus.ACTIVE,
            acquired_on=date(2025, 1, 1),
            tag_attempts=0,
        )
        session.add(row)
        await session.commit()
        garment = str(row.id)
    async with client_for(sessionmaker_for_test) as client:
        bare = await client.post(
            f"/api/closet/garments/{garment}/decision", json={"outcome": "pack"}
        )
        dated = await client.post(
            f"/api/closet/garments/{garment}/decision",
            json={"outcome": "pack", "back_on": "2027-03-10"},
        )
    assert bare.status_code == 422
    assert "Tag this piece first" in bare.json()["detail"]
    assert dated.status_code == 200


async def test_an_empty_opinion_answer_replaces_the_batch(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    good = FakeProvider(opinion_for(("never worn", "Not your colours.")))
    async with client_for(sessionmaker_for_test, good) as client:
        await client.post("/api/closet/jobs/opinion")
    async with client_for(
        sessionmaker_for_test, FakeProvider({"opinions": []})
    ) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
        body = (await client.get("/api/closet/review")).json()
    assert run["state"] == "ok" and run["opinions"] == 0 and "note" not in run
    assert [card["opinion"] for card in body["deck"]] == [None, None, None]
    assert body["opinion_batch_on"] == DAY.isoformat()


async def test_an_old_opinion_batch_is_not_shown(sessionmaker_for_test):
    await seed(sessionmaker_for_test)
    good = FakeProvider(opinion_for(("never worn", "Not your colours.")))
    async with client_for(sessionmaker_for_test, good) as client:
        await client.post("/api/closet/jobs/opinion")
    later = DAY + timedelta(days=22)
    async with client_for(sessionmaker_for_test, day=later) as client:
        body = (await client.get("/api/closet/review")).json()
    assert body["opinion_batch_on"] is None
    assert all(card["opinion"] is None for card in body["deck"])


async def test_an_opinion_past_its_budget_keeps_the_last_batch(
    sessionmaker_for_test, monkeypatch
):
    await seed(sessionmaker_for_test)
    good = FakeProvider(opinion_for(("never worn", "Not your colours.")))
    async with client_for(sessionmaker_for_test, good) as client:
        await client.post("/api/closet/jobs/opinion")

    class Slow:
        async def complete_json(self, prompt, schema, images=None, trace=None):
            await asyncio.sleep(5)

    monkeypatch.setattr(closet_review_routes, "OPINION_BUDGET_S", 0.05)
    async with client_for(sessionmaker_for_test, Slow()) as client:
        run = (await client.post("/api/closet/jobs/opinion")).json()
        body = (await client.get("/api/closet/review")).json()
    assert run["state"] == "skipped" and run["ok"] is True
    assert run["note"] == "The model ran out of time"
    assert body["deck"][0]["opinion"] == "Not your colours."


async def test_a_failed_opinion_job_records_it_and_keeps_the_batch(
    sessionmaker_for_test, monkeypatch
):
    await seed(sessionmaker_for_test)
    good = FakeProvider(opinion_for(("never worn", "Not your colours.")))
    async with client_for(sessionmaker_for_test, good) as client:
        await client.post("/api/closet/jobs/opinion")

    def broken(*args, **kwargs):
        raise RuntimeError("prompt exploded")

    monkeypatch.setattr(closet_review_routes.closet_opinion, "build_prompt", broken)
    async with client_for(sessionmaker_for_test, FakeProvider()) as client:
        with pytest.raises(RuntimeError):
            await client.post("/api/closet/jobs/opinion")
    status = await setting(sessionmaker_for_test, "opinion.last_run")
    assert status is not None
    assert status["state"] == "failed" and status["ok"] is False
    assert "prompt exploded" in status["note"]
    batch = await setting(sessionmaker_for_test, "opinion.batch")
    assert batch is not None
    assert batch["opinions"] and batch["batch_on"] == DAY.isoformat()


async def test_a_deck_card_carries_the_garments_own_size_before_the_profiles(
    sessionmaker_for_test,
):
    """#399: the Sell checklist reads `size`: the garment's wins, the profile's
    size for its category is the fallback, and a piece with neither has none."""
    ids = await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(ClosetProfile(id=1, sizes={"top": "M", "bottom": "32"}))
        own = await session.get(Garment, uuid.UUID(ids["linen shirt"]))
        own.size = "Large"
        await session.commit()
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/review")).json()
    sizes = {c["garment"]["name"]: c["size"] for c in body["deck"]}
    assert sizes == {"never worn": "M", "linen shirt": "Large", "shorts": "32"}
    # #1341: a listing draft reads the profile's sizes for the pieces off the deck
    assert body["sizes"] == {"top": "M", "bottom": "32"}


async def test_the_review_reads_the_kept_decisions_once(sessionmaker_for_test):
    """#983: the deck and the banner both need the turn's kept set; it is one
    read, shared."""
    from sqlalchemy import event

    await seed(sessionmaker_for_test)
    seen: list[str] = []

    def record(conn, cursor, statement, *rest):
        if "FROM garment_decisions" in statement and "outcome = $1" in statement:
            seen.append(statement)

    engine = sessionmaker_for_test.kw["bind"].sync_engine
    event.listen(engine, "before_cursor_execute", record)
    try:
        async with client_for(sessionmaker_for_test) as client:
            response = await client.get("/api/closet/review")
    finally:
        event.remove(engine, "before_cursor_execute", record)
    assert response.status_code == 200
    assert len(seen) == 1


# --- sale price and the Listed list (#1343) ---------------------------------

LISTED = [("jacket", "outer", 0, {"status": GarmentStatus.LISTED})]


async def sale_prices(factory) -> list[tuple[str, Decimal | None]]:
    async with factory() as session:
        rows = await session.execute(
            select(GarmentDecision.outcome, GarmentDecision.sold_price)
        )
        return [(outcome.value, price) for outcome, price in rows]


@pytest.mark.parametrize("body", [None, {}, {"sold_price": None}])
async def test_mark_sold_without_a_price(sessionmaker_for_test, body):
    ids = await seed(sessionmaker_for_test, LISTED)
    url = f"/api/closet/garments/{ids['jacket']}/sold"
    async with client_for(sessionmaker_for_test) as client:
        if body is None:
            answer = await client.post(url)
        else:
            answer = await client.post(url, json=body)
    assert answer.status_code == 200
    assert answer.json()["sold_price"] is None
    assert answer.json()["status"] == "gone"
    assert await sale_prices(sessionmaker_for_test) == [("sold", None)]


async def test_mark_sold_with_a_json_header_and_no_body(sessionmaker_for_test):
    """What the page sends for an empty price."""
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(
            f"/api/closet/garments/{ids['jacket']}/sold",
            headers={"Content-Type": "application/json"},
            content=b"",
        )
    assert answer.status_code == 200
    assert answer.json()["sold_price"] is None


@pytest.mark.parametrize(
    ("sent", "answered"),
    [("12.50", "12.50"), ("12.5", "12.50"), ("999999.99", "999999.99")],
)
async def test_mark_sold_records_and_repeats_the_price(
    sessionmaker_for_test, sent, answered
):
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(
            f"/api/closet/garments/{ids['jacket']}/sold", json={"sold_price": sent}
        )
    assert answer.status_code == 200
    assert answer.json()["sold_price"] == answered
    assert await sale_prices(sessionmaker_for_test) == [("sold", Decimal(answered))]


@pytest.mark.parametrize("price", ["0", "-1", "1000000", "1.234", "lots", "NaN"])
async def test_a_refused_price_writes_nothing(sessionmaker_for_test, price):
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(
            f"/api/closet/garments/{ids['jacket']}/sold", json={"sold_price": price}
        )
    assert answer.status_code == 422
    assert (await statuses(sessionmaker_for_test))["jacket"] == ("listed", None)
    assert await sale_prices(sessionmaker_for_test) == []


async def test_a_price_on_a_garment_not_listed_is_409(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(
            f"/api/closet/garments/{ids['tee']}/sold", json={"sold_price": "5"}
        )
    assert answer.status_code == 409
    assert await sale_prices(sessionmaker_for_test) == []


async def test_undo_removes_the_sale_and_its_price(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        sold = (
            await client.post(
                f"/api/closet/garments/{ids['jacket']}/sold",
                json={"sold_price": "45"},
            )
        ).json()
        undone = await client.post("/api/closet/undo", json={"token": sold["undo"]})
    assert undone.status_code == 200
    assert (await statuses(sessionmaker_for_test))["jacket"] == ("listed", None)
    # No sale row, no price, and no `kept` row either: undo is not a hand save.
    assert await sale_prices(sessionmaker_for_test) == []


async def test_a_decision_answers_without_a_sale_price(sessionmaker_for_test):
    ids = await seed(sessionmaker_for_test)
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(
            f"/api/closet/garments/{ids['tee']}/decision", json={"outcome": "keep"}
        )
    assert set(answer.json()) == {"undo", "id", "status"}


def _listed(name, n, **extra) -> Garment:
    return Garment(
        name=name,
        status=GarmentStatus.LISTED,
        seasons=[],
        tag_attempts=0,
        created_at=datetime(2026, 1, n, 12, tzinfo=UTC),
        **extra,
    )


async def test_a_listed_garment_without_a_category_is_on_review(
    sessionmaker_for_test,
):
    await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        late = _listed("late", 3, category=GarmentCategory.TOP)
        bare = _listed("bare", 2, in_hamper_since=date(2026, 11, 1))
        session.add_all([late, bare])
        await session.flush()
        session.add_all(
            [
                Wear(garment_id=bare.id, worn_on=date(2026, 10, 1)),
                Wear(garment_id=bare.id, worn_on=date(2026, 9, 1)),
                Wear(garment_id=bare.id, worn_on=date(2024, 1, 1)),
                GarmentImage(garment_id=bare.id, webp=b"RIFF", width=4, height=5),
                GarmentProduct(garment_id=bare.id, price=Decimal("30.00")),
            ]
        )
        await session.commit()
        bare_id = str(bare.id)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/review")).json()
        counted = (await client.get("/api/closet/counts")).json()
        sold = await client.post(f"/api/closet/garments/{bare_id}/sold")
    assert [g["name"] for g in body["listed"]] == ["bare", "late"]
    shown = body["listed"][0]
    assert shown["category"] is None
    assert shown["wears_12mo"] == 2
    assert shown["last_worn"] == "2026-10-01"
    assert shown["product_price"] == "30.00"
    assert shown["image"] is not None
    assert shown["in_hamper"] is True
    assert "bare" not in deck_names(body)
    assert body["tiles"]["active"] == 6
    # The three seeded cards, and no more.
    assert body["tiles"]["flagged"] == counted["flagged"] == 3
    assert sold.status_code == 200


async def test_the_listed_list_costs_no_query_per_row(sessionmaker_for_test):
    engine = sessionmaker_for_test.kw["bind"].sync_engine
    seen: list[str] = []

    def record(conn, cursor, statement, *rest):
        seen.append(statement)

    async def queries() -> int:
        seen.clear()
        event.listen(engine, "before_cursor_execute", record)
        try:
            async with client_for(sessionmaker_for_test) as client:
                assert (await client.get("/api/closet/review")).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return len(seen)

    async with sessionmaker_for_test() as session:
        session.add(_listed("one", 1))
        await session.commit()
    first = await queries()
    async with sessionmaker_for_test() as session:
        session.add_all([_listed("two", 2), _listed("three", 3)])
        await session.commit()
    assert await queries() == first


# --- the current sale (#1344) ----------------------------------------------


def sale_url(garment_id) -> str:
    return f"/api/closet/garments/{garment_id}/sale"


async def sell(client, garment_id, price=None) -> dict:
    answer = await client.post(
        f"/api/closet/garments/{garment_id}/sold", json={"sold_price": price}
    )
    assert answer.status_code == 200
    return answer.json()


async def test_the_sale_routes_are_401_signed_out(sessionmaker_for_test):
    url = sale_url(uuid.uuid4())
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.get(url)).status_code == 401
        answer = await client.patch(url, json={"sold_price": "5"})
    assert answer.status_code == 401


@pytest.mark.parametrize(("price", "shown"), [("45", "45.00"), (None, None)])
async def test_the_sale_is_read(sessionmaker_for_test, price, shown):
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        await sell(client, ids["jacket"], price)
        answer = await client.get(sale_url(ids["jacket"]))
    assert answer.status_code == 200
    assert answer.json() == {"decided_on": "2026-11-10", "sold_price": shown}


@pytest.mark.parametrize(
    ("sent", "answered"),
    [("12.5", "12.50"), ("999999.99", "999999.99"), (None, None)],
)
async def test_the_sale_price_is_changed_and_cleared(
    sessionmaker_for_test, sent, answered
):
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        await sell(client, ids["jacket"], "45")
        answer = await client.patch(sale_url(ids["jacket"]), json={"sold_price": sent})
        read = await client.get(sale_url(ids["jacket"]))
    body = {"decided_on": "2026-11-10", "sold_price": answered}
    assert answer.status_code == 200
    assert answer.json() == body
    assert read.json() == body
    stored = None if answered is None else Decimal(answered)
    assert await sale_prices(sessionmaker_for_test) == [("sold", stored)]


@pytest.mark.parametrize(
    "body",
    [{}]
    + [
        {"sold_price": price}
        for price in ["0", "-1", "1000000", "1.234", "lots", "NaN"]
    ],
)
async def test_a_refused_correction_changes_nothing(sessionmaker_for_test, body):
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        await sell(client, ids["jacket"], "45")
        answer = await client.patch(sale_url(ids["jacket"]), json=body)
    assert answer.status_code == 422
    assert await sale_prices(sessionmaker_for_test) == [("sold", Decimal("45.00"))]


async def no_sale(client, garment_id) -> None:
    url = sale_url(garment_id)
    assert (await client.get(url)).status_code == 404
    answer = await client.patch(url, json={"sold_price": "5"})
    assert answer.status_code == 404


async def test_there_is_no_sale_without_a_current_one(sessionmaker_for_test):
    ids = await seed(
        sessionmaker_for_test,
        [
            ("donated", "top", 0, {}),
            ("by hand", "top", 0, {"status": GarmentStatus.GONE}),
            ("returned", "outer", 0, {"status": GarmentStatus.LISTED}),
        ],
    )
    async with client_for(sessionmaker_for_test) as client:
        await client.post(
            f"/api/closet/garments/{ids['donated']}/decision",
            json={"outcome": "donate"},
        )
        await sell(client, ids["returned"], "45")
        assert (await client.get(sale_url(ids["returned"]))).status_code == 200
        async with sessionmaker_for_test() as session:
            row = await session.get(Garment, uuid.UUID(ids["returned"]))
            row.status = GarmentStatus.ACTIVE
            await session.commit()
        for garment_id in [*ids.values(), uuid.uuid4()]:
            await no_sale(client, garment_id)
    assert sorted(await sale_prices(sessionmaker_for_test)) == [
        ("donated", None),
        ("sold", Decimal("45.00")),
    ]


async def test_undo_after_a_correction_removes_the_row_and_its_price(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test, LISTED)
    async with client_for(sessionmaker_for_test) as client:
        made = await sell(client, ids["jacket"], "45")
        fixed = await client.patch(sale_url(ids["jacket"]), json={"sold_price": "50"})
        assert fixed.status_code == 200
        undone = await client.post("/api/closet/undo", json={"token": made["undo"]})
        await no_sale(client, ids["jacket"])
    assert undone.status_code == 200
    assert await sale_prices(sessionmaker_for_test) == []


async def test_a_correction_locks_the_garment_before_it_reads_the_sale(
    sessionmaker_for_test,
):
    ids = await seed(sessionmaker_for_test, LISTED)
    engine = sessionmaker_for_test.kw["bind"].sync_engine
    seen: list[str] = []

    def record(conn, cursor, statement, *rest):
        seen.append(statement)

    async with client_for(sessionmaker_for_test) as client:
        await sell(client, ids["jacket"], "45")
        event.listen(engine, "before_cursor_execute", record)
        try:
            await client.patch(sale_url(ids["jacket"]), json={"sold_price": "50"})
        finally:
            event.remove(engine, "before_cursor_execute", record)
    lock = next(i for i, sql in enumerate(seen) if "FOR UPDATE" in sql)
    read = next(i for i, sql in enumerate(seen) if "garment_decisions" in sql)
    assert lock < read


# --- the "Sold or donated" tile (#1345) ------------------------------------


async def gone_tile(factory, day) -> int:
    async with client_for(factory, day=day) as client:
        return (await client.get("/api/closet/review")).json()["tiles"][
            "gone_this_year"
        ]


async def add_decisions(factory, garment_id, *rows) -> None:
    async with factory() as session:
        for hour, (outcome, on) in enumerate(rows):
            session.add(
                GarmentDecision(
                    garment_id=uuid.UUID(garment_id),
                    outcome=outcome,
                    decided_on=on,
                    created_at=datetime(2026, 1, 1, hour, tzinfo=UTC),
                )
            )
        await session.commit()


GONE = {"status": GarmentStatus.GONE}


async def test_the_tile_counts_garments_not_rows(sessionmaker_for_test):
    ids = await seed(
        sessionmaker_for_test,
        [
            ("sold twice", "top", 0, GONE),
            ("donated", "top", 0, GONE),
            ("brought back", "top", 0, {}),
            ("returned then by hand", "top", 0, GONE),
            ("by hand", "top", 0, GONE),
        ],
    )
    sold, kept = GarmentOutcome.SOLD, GarmentOutcome.KEPT
    march, april = date(2026, 3, 1), date(2026, 4, 1)
    factory = sessionmaker_for_test
    await add_decisions(factory, ids["sold twice"], (sold, march), (sold, april))
    await add_decisions(factory, ids["donated"], (GarmentOutcome.DONATED, march))
    await add_decisions(factory, ids["brought back"], (sold, march))
    await add_decisions(
        factory, ids["returned then by hand"], (sold, march), (kept, april)
    )
    assert await gone_tile(factory, date(2026, 11, 10)) == 2


async def test_the_tile_turns_over_with_the_year(sessionmaker_for_test):
    ids = await seed(
        sessionmaker_for_test,
        [("old year", "top", 0, GONE), ("new year", "top", 0, GONE)],
    )
    factory = sessionmaker_for_test
    sold = GarmentOutcome.SOLD
    eve = date(2026, 12, 31)
    await add_decisions(factory, ids["old year"], (sold, eve), (sold, eve))
    assert await gone_tile(factory, date(2026, 12, 31)) == 1
    assert await gone_tile(factory, date(2027, 1, 1)) == 0
    await add_decisions(factory, ids["new year"], (sold, date(2027, 1, 1)))
    assert await gone_tile(factory, date(2027, 1, 1)) == 1
