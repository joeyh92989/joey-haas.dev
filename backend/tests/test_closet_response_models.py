"""#375: every closet route declares a response model, and the models add and
drop nothing (the keys today's bodies carry)."""

from __future__ import annotations

import pytest
from fastapi import FastAPI

from closet.looks_routes import router as looks_router
from closet.review_routes import ReviewDeps, install
from closet.routes import install as install_closet
from closet.trips_routes import router as trips_router
from closet.wardrobe.deps import ClosetDeps
from tests import test_closet_review as review
from tests import test_closet_routes as garments
from tests import test_closet_today as today
from tests.closet_today_support import install_today

pytestmark = pytest.mark.asyncio

# Routes that answer no JSON, so a model would be wrong: the delete is a 204
# and the photo is WebP bytes (or a 304).
NO_MODEL = {
    ("delete", "/api/closet/garments/{garment_id}"),
    ("get", "/api/closet/garments/{garment_id}/image"),
    ("get", "/api/closet/jobs/cutouts/{garment_id}/photo"),
    ("delete", "/api/closet/feedback/{feedback_id}"),
    ("delete", "/api/closet/days/{day}"),
    ("delete", "/api/closet/looks/{look_id}"),
    ("delete", "/api/closet/trips/{trip_id}"),
    ("delete", "/api/closet/wore/{day}"),
}

GARMENT_KEYS = {
    "id", "name", "category", "subtype", "brand", "primary_color", "primary_hex",
    "secondary_color", "secondary_hex", "color_name", "color_source", "size",
    "pattern", "material", "warmth",
    "formality", "graphic", "seasons", "notes", "acquired_on", "status", "back_on",
    "tag_source", "tag_attempts", "created_at", "updated_at", "image",
    "wears_12mo", "last_worn", "in_hamper_since", "last_washed_on", "in_hamper",
    "wears_since_wash", "paid", "product_price", "cutout_state", "cutout_luma",
}  # fmt: skip
PLAN_KEYS = {
    "day", "occasion", "bike", "planned_at", "ranked_by", "picked_by", "model_note",
    "weather", "lead", "alternatives", "footnote", "lock", "relaxed", "short",
    "photos", "funnel",
}  # fmt: skip


async def test_every_json_route_declares_a_response_model(sessionmaker_for_test):
    factory = sessionmaker_for_test
    app = FastAPI()
    for router in (
        looks_router,
        trips_router,
    ):
        app.include_router(router)
    app.state.session_factory = factory
    install_closet(app, ClosetDeps())
    install_today(app, factory)
    install(app, ReviewDeps())
    unpinned, seen = [], 0
    for path, methods in app.openapi()["paths"].items():
        if not path.startswith("/api/closet"):
            continue
        for method, op in methods.items():
            seen += 1
            if (method, path) in NO_MODEL:
                continue
            ok = op["responses"].get("200") or op["responses"].get("201")
            schema = ok.get("content", {}).get("application/json", {}).get("schema")
            if schema in (None, {}) or schema == {"type": "object"}:
                unpinned.append(f"{method.upper()} {path}")
    # 33 + the week engine's five (#557): GET /days, PUT and DELETE /days/{day},
    # POST /week/plan, POST /plans/{day}/pin; and the plan queue's (#558)
    # POST /plans/queue/run; and the read-only GET /week (#562); and the
    # Week page's edit (#563): POST /plans/{day}/swap; and What-if (#564):
    # GET /whatif; and the weekly baseline job (#560): POST /jobs/week.
    # + laundry (#830): POST and DELETE /garments/{id}/hamper, POST /laundry,
    # POST /laundry/undo.
    # + saved looks (#835): GET, POST /looks, GET, PATCH, DELETE /looks/{id}.
    # The apply route (POST /plans/{day}/look) is counted: 53.
    # + undo a past wear (#833): DELETE /wore/{day} (a 204, in NO_MODEL).
    # + history (#834): GET /history.
    # + saved trips (#846): GET, POST /trips, GET, PATCH, DELETE /trips/{id}
    # (the delete is a 204, in NO_MODEL).
    # + plan and re-plan (#846): POST /trips/{id}/plan.
    # + swap and check (#846): PUT /trips/{id}/swaps and /trips/{id}/checked.
    # + swap pool (#847): GET /trips/{id}/pool.
    # + counts (#1078): GET /counts.
    # + cutout switch (#850): PUT /garments/{id}/cutout.
    # + cutout job (#851): GET /jobs/cutouts/pending, POST /jobs/cutouts/summary,
    # POST /jobs/cutouts/{id}, and the photo bytes (in NO_MODEL).
    # + the current sale (#1344): GET and PATCH /garments/{id}/sale.
    assert seen == 72
    assert unpinned == []


async def test_garment_bodies_keep_their_exact_keys(sessionmaker_for_test):
    async with garments.client_for(sessionmaker_for_test) as client:
        made = (await client.post("/api/closet/garments", json={})).json()
        listed = (await client.get("/api/closet/garments")).json()
        profile = (await client.get("/api/closet/profile")).json()
        status = (await client.get("/api/closet/status")).json()
        tagged = (await client.post("/api/closet/tag")).json()
    assert set(made) == GARMENT_KEYS
    assert set(listed) == {"garments", "counts", "temperature_flags"}
    assert set(listed["garments"][0]) == GARMENT_KEYS
    assert set(listed["counts"]) == {
        "total", "untagged", "active", "packed", "listed", "gone", "in_hamper",
    }  # fmt: skip
    assert set(profile) == {
        "sizes", "coloring", "build_fit", "style_words", "dislikes",
        "weekly_occasions", "weekly_bike", "spring_turn", "autumn_turn",
        "repeat_top_days", "repeat_outfit_weeks", "tag_budget", "plan_budget",
        "plan_day",
        "wears_before_wash",
        "rank_images",
        "occasions",
    }  # fmt: skip
    assert status == {
        "tag.last_run": None,
        "plan.last_run": None,
        "opinion.last_run": None,
        "weather.last_run": None,
        "week.last_run": None,
        "cutout.last_run": None,
    }
    assert set(tagged) == {"tagged", "calls", "note", "remaining", "retag_remaining"}


async def test_tag_job_summary_keeps_its_exact_keys(sessionmaker_for_test):
    async with garments.client_for(sessionmaker_for_test) as client:
        body = (await client.post("/api/closet/jobs/tag")).json()
    assert set(body) == {
        "at",
        "state",
        "ok",
        "tagged",
        "calls",
        "remaining",
        "filled",
        "fill_remaining",
        "retagged",
        "retag_remaining",
        "note",
    }


async def test_today_bodies_keep_their_exact_keys(sessionmaker_for_test):
    ids = await today.seed(sessionmaker_for_test)
    async with today.client_for(sessionmaker_for_test, no_model=True) as client:
        body = (await client.get("/api/closet/today")).json()
        assert set(body) == {
            "plan", "queue_state", "queue_note", "planned_just_now", "worn",
            "defaults", "occasions",
        }  # fmt: skip
        assert set(body["plan"]) == PLAN_KEYS
        assert set(body["plan"]["footnote"]) == {"active", "fit", "skipped_recent"}
        assert set(body["plan"]["weather"]) == {
            "low", "high", "swing", "wet", "snow", "forecast", "sentence", "hours",
        }  # fmt: skip
        assert set(body["plan"]["lead"]) == {"garments", "reason", "ranked_by"}
        assert set(body["plan"]["lead"]["garments"][0]) == {
            "slot", "id", "name", "primary_color", "color_name", "primary_hex",
            "secondary_hex", "image", "cutout_luma", "qualifier", "transient",
        }  # fmt: skip
        assert set(body["defaults"]) == {"occasion", "bike"}
        candidates = (await client.get("/api/closet/candidates?slot=top")).json()
        assert set(candidates) == {"slot", "candidates"}
        wore = (
            await client.post(
                "/api/closet/wore",
                json=today._wore(ids, ("top", "navy oxford")),
            )
        ).json()
        assert set(wore) == {"worn", "moved"}
        assert wore["moved"] == []
        assert set(wore["worn"]) == {"id", "occasion", "bike", "source", "garments"}
        job = (await client.post("/api/closet/jobs/plan")).json()
    assert set(job) == {
        "at", "state", "ok", "day", "occasion", "bike", "ranked_by", "note", "plans",
        "queue",
    }  # fmt: skip
    assert set(job["plans"][0]) == {"occasion", "ranked_by", "note"}
    assert set(job["queue"]) == {
        "ranked", "struck", "failed", "waiting", "skipped",
    }  # fmt: skip
    async with today.client_for(sessionmaker_for_test, no_model=True) as client:
        run = (await client.post("/api/closet/plans/queue/run")).json()
    assert set(run) == {"ranked", "struck", "failed", "waiting", "moved"}


async def test_feedback_bodies_keep_their_exact_keys(sessionmaker_for_test):
    ids = await today.seed(sessionmaker_for_test)
    sent = {"garment_id": ids["navy oxford"], "kind": "not_today"}
    async with today.client_for(sessionmaker_for_test, no_model=True) as client:
        added = (await client.post("/api/closet/feedback", json=sent)).json()
        listed = (await client.get("/api/closet/feedback")).json()
    keys = {"id", "garment_id", "kind", "occasion", "day", "created_at"}
    assert set(added) == keys
    assert set(listed) == {"day", "feedback"}
    assert set(listed["feedback"][0]) == keys | {
        "name", "slot", "primary_color", "primary_hex",
    }  # fmt: skip


async def test_review_bodies_keep_their_exact_keys(sessionmaker_for_test):
    ids = await review.seed(sessionmaker_for_test)
    async with review.client_for(sessionmaker_for_test, no_model=True) as client:
        body = (await client.get("/api/closet/review")).json()
        assert set(body) == {
            "day", "turn", "next_turn", "banner", "tiles", "deck", "due_back",
            "listed", "opinion_batch_on", "sizes",
        }  # fmt: skip
        assert set(body["turn"]) == {"name", "on", "open"}
        assert set(body["banner"]) == {"turn", "turn_on", "season", "count", "until"}
        assert set(body["deck"][0]) == {
            "garment", "flags", "opinion", "suggested", "back_on", "size",
        }  # fmt: skip
        assert set(body["deck"][0]["garment"]) == GARMENT_KEYS
        decided = (
            await client.post(
                f"/api/closet/garments/{ids['never worn']}/decision",
                json={"outcome": "sell"},
            )
        ).json()
        assert set(decided) == {"undo", "id", "status"}
        undone = (
            await client.post("/api/closet/undo", json={"token": decided["undo"]})
        ).json()
        assert set(undone) == {"ids", "skipped"}
        packed = (await client.post("/api/closet/pack-all")).json()
        assert set(packed) == {"ids", "undo"}
        dismissed = (await client.post("/api/closet/review/dismiss")).json()
        job = (await client.post("/api/closet/jobs/opinion")).json()
    assert set(dismissed) == {"turn_on"}
    # a run that stored nothing new carries a note key, a clean one does not
    assert {"at", "ok", "flagged", "state", "opinions"} <= set(job)


async def test_the_photo_route_answers_a_garment_body(sessionmaker_for_test):
    async with garments.client_for(sessionmaker_for_test) as client:
        made = (await client.post("/api/closet/garments", json={})).json()
        response = await client.post(
            f"/api/closet/garments/{made['id']}/photo",
            files={"photo": ("a.jpg", garments.jpeg(), "image/jpeg")},
        )
    assert set(response.json()) == GARMENT_KEYS


async def test_week_bodies_keep_their_exact_keys(sessionmaker_for_test):
    from tests.test_closet_week import DAY, iso, pin, plan_week, seed_week

    await seed_week(sessionmaker_for_test)
    async with today.client_for(sessionmaker_for_test, no_model=True) as client:
        put = (
            await client.put(f"/api/closet/days/{iso(3)}", json={"bike": True})
        ).json()
        listed = (
            await client.get(f"/api/closet/days?from={iso(0)}&to={iso(0)}")
        ).json()
        week = (await plan_week(client, 0, 1)).json()
        pinned = (await pin(client, 0)).json()
    assert set(put) == {"day", "occasion", "bike", "override", "unpinned"}
    assert set(put["override"]) == {"occasion", "bike"}
    assert set(listed[0]) == {"day", "occasion", "bike", "override"}
    assert set(week) == {"days", "moved", "queued"}  # #563
    assert set(week["days"][0]) == {"day", "occasion", "bike", "state", "plan", "notes"}
    assert set(week["days"][0]["plan"]) >= PLAN_KEYS - {"short"}
    assert pinned == {
        "day": DAY.isoformat(),
        "occasion": "office",
        "bike": False,
        "state": "pinned",
    }


async def test_swap_body_keeps_its_exact_keys(sessionmaker_for_test):
    from tests.test_closet_week import iso, plan_week, seed_week

    ids = await seed_week(sessionmaker_for_test)
    async with today.client_for(sessionmaker_for_test, no_model=True) as client:
        planned = (await plan_week(client, 0, 1)).json()["days"][0]["plan"]
        used = next(g["id"] for g in planned["lead"]["garments"] if g["slot"] == "top")
        pick = next(i for n, i in ids.items() if n.startswith("top") and i != used)
        swapped = (
            await client.post(
                f"/api/closet/plans/{iso(0)}/swap",
                json={"slot": "top", "garment_id": pick},
            )
        ).json()
    assert set(swapped) == {"day", "occasion", "bike", "state", "plan", "moved"}
    assert set(swapped["plan"]) >= PLAN_KEYS - {"short"}
    assert swapped["moved"] == []


async def test_week_read_body_keeps_its_exact_keys(sessionmaker_for_test):
    from tests.test_closet_week_read import DAY_KEYS

    async with today.client_for(sessionmaker_for_test, no_model=True) as client:
        body = (await client.get("/api/closet/week")).json()
    assert set(body) == {
        "today", "start", "edit_until", "plan_budget", "queue_strikes", "days",
    }  # fmt: skip
    assert set(body["days"][0]) == DAY_KEYS


async def test_whatif_body_keeps_its_exact_keys(sessionmaker_for_test):
    async with today.client_for(sessionmaker_for_test, no_model=True) as client:
        body = (await client.get("/api/closet/whatif")).json()
    assert set(body) == {
        "today", "first", "last", "day", "occasion", "bike", "defaults", "temps",
        "day_weather", "plan",
    }  # fmt: skip
    assert set(body["defaults"]) == {"occasion", "bike"}
    assert set(body["day_weather"]) == {
        "low", "high", "swing", "wet", "snow", "forecast", "sentence", "hours",
    }  # fmt: skip
    # the picks carry the keys a stored plan does (no `short` on a full pool)
    assert set(body["plan"]) >= PLAN_KEYS - {"short"}


async def test_the_sold_body_adds_only_the_price(sessionmaker_for_test):
    factory = sessionmaker_for_test
    ids = await review.seed(
        factory, [("jacket", "outer", 0, {"status": review.GarmentStatus.LISTED})]
    )
    async with review.client_for(factory) as client:
        sold = (await client.post(f"/api/closet/garments/{ids['jacket']}/sold")).json()
    assert set(sold) == {"undo", "id", "status", "sold_price"}
