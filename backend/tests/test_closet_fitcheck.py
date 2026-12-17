"""The fit-check route (#842): a product link, its photo, one tag call.

Store answers are the recorded Marine Layer and Duer fixtures plus the
SYNTHETIC two-colour product, read by the real parsers; only the network
(`closet.fitcheck_routes.resolve` and `.fetch_image`) and the model are
replaced."""

from __future__ import annotations

import asyncio
import base64
import dataclasses
import io
import json
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import date, timedelta
from pathlib import Path

import httpx2
import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from PIL import Image as PILImage
from sqlalchemy import func, select
from starlette.middleware.sessions import SessionMiddleware

import closet.resolver as cr
from closet import domain as closet
from closet import fitcheck_routes as closet_fitcheck_routes
from closet import images as closet_images
from closet.colors import colour_family
from closet.fitcheck_routes import FitcheckDeps
from closet.fitcheck_routes import install as install_fitcheck
from intake.seed_image import ImageFetchError, fetch_image
from llm import LLMError
from models import (
    ClosetProfile,
    Garment,
    GarmentCategory,
    GarmentFeedback,
    GarmentFeedbackKind,
    GarmentImage,
    GarmentProduct,
    GarmentStatus,
    IntakeEntry,
    OutfitPlan,
    Wear,
)
from tests.test_closet_resolver import one_per_colour, shopify
from tests.test_closet_routes import jpeg
from tests.test_closet_today import FakeProvider

pytestmark = pytest.mark.asyncio

FIXTURES = Path(__file__).parent / "fixtures" / "closet"
ML = "https://www.marinelayer.com/products/chalet-lounge-pant"
DUER = "https://www.duer.com/products/no-sweat-athletic-taper-chestnut"
MULTI = "https://small-brand.test/products/test-crew"
NOIMG = "https://small-brand.test/products/no-image-first"
NOCOLOUR = "https://small-brand.test/products/pattern"
BADHOST = "https://small-brand.test/products/bad-photo-host"
PIPE = "https://one-per-colour.test/products/shirt-cocoa"
REFUSED = "https://refuses.test/products/x"
RED = "https://cdn.test/red.jpg"
BLUE = "https://cdn.test/blue.jpg"
URL = "/api/closet/fit-check"


def recorded(name: str) -> dict:
    return json.loads((FIXTURES / f"{name}_product.json").read_text())


def tagged(**attributes) -> dict:
    """A one-photo tag answer: a SYNTHETIC green overshirt unless overridden."""
    base = {
        "name": "green overshirt",
        "category": "top",
        "primary_color": "green",
        "primary_hex": "#336633",
        "warmth": 2,
        "formality": 3,
    }
    return {"items": [{"index": 0, "attributes": {**base, **attributes}}]}


def parsed(raw: dict, url: str) -> cr.Product:
    product = cr.parse_shopify_json(raw, url)
    assert product is not None
    return product


def answers() -> dict[str, cr.Product]:
    multi = parsed(shopify(), MULTI)
    red, blue = multi.colours
    no_image_first = dataclasses.replace(
        multi, colours=(dataclasses.replace(red, image_url=None), blue)
    )
    return {
        NOCOLOUR: dataclasses.replace(multi, colours=()),
        BADHOST: dataclasses.replace(
            multi,
            colours=(dataclasses.replace(red, image_url="https://a..b.com/x.jpg"),),
        ),
        ML: parsed(recorded("marinelayer"), ML),
        DUER: parsed(recorded("duer"), DUER),
        MULTI: parsed(shopify(), MULTI),
        NOIMG: no_image_first,
        PIPE: parsed(
            one_per_colour("The Classic Short-Sleeve Shirt in Linen | Cocoa"), PIPE
        ),
    }


def install_network(monkeypatch, on_call=None, photo=None) -> dict[str, list[str]]:
    """Replace the resolver and the photo fetch. `on_call` runs inside each
    (the probe's `Recorder.check`); `photo` answers a fetch (default: a JPEG,
    a 404 for the blue one)."""
    found = answers()
    calls: dict[str, list[str]] = {"resolve": [], "fetch": []}

    async def fake_resolve(url, *, fetcher=None):
        if on_call:
            on_call()
        url = cr.normalise(url)
        calls["resolve"].append(url)
        if url in found:
            return cr.Resolution(url, product=found[url])
        return cr.Resolution(
            url,
            code="robots",
            message="refuses.test asks programs not to read that page "
            "(robots.txt); the link is kept as typed",
        )

    async def fake_fetch(url, **_):
        if on_call:
            on_call()
        calls["fetch"].append(url)
        if photo is not None:
            return await photo(url)
        if url == BLUE:
            raise ImageFetchError("the store answered 404")
        return jpeg(1600, 1200)

    monkeypatch.setattr(closet_fitcheck_routes, "resolve", fake_resolve)
    monkeypatch.setattr(closet_fitcheck_routes, "fetch_image", fake_fetch)
    return calls


@asynccontextmanager
async def client_for(
    factory, provider=None, signed_in=True, provider_factory=None, today=None
):
    app = FastAPI()
    app.state.session_factory = factory
    install_fitcheck(
        app,
        FitcheckDeps(
            provider_factory=provider_factory
            or (lambda: provider if provider is not None else FakeProvider()),
            **({"today": today} if today else {}),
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


@pytest.fixture(autouse=True)
def network(monkeypatch):
    return install_network(monkeypatch)


async def test_signed_out_is_401(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, signed_in=False) as client:
        assert (await client.post(URL, json={"url": MULTI})).status_code == 401


async def test_no_model_is_503_before_any_network(sessionmaker_for_test, network):
    app = FastAPI()
    app.state.session_factory = sessionmaker_for_test
    install_fitcheck(app, FitcheckDeps())

    @app.middleware("http")
    async def _sign_in(request, call_next):
        request.session["user"] = {"sub": "1", "email": "admin@example.com"}
        return await call_next(request)

    app.add_middleware(SessionMiddleware, secret_key="test-secret", https_only=False)
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        response = await client.post(URL, json={"url": MULTI})
    assert response.status_code == 503
    assert response.json()["detail"] == "No model is configured"
    assert network == {"resolve": [], "fetch": []}


async def test_a_provider_that_cannot_be_built_is_503_before_any_network(
    sessionmaker_for_test, network
):
    def build():
        raise LLMError("GEMINI_API_KEY is not set")

    async with client_for(sessionmaker_for_test, provider_factory=build) as client:
        response = await client.post(URL, json={"url": MULTI})
    assert response.status_code == 503
    assert "No model key" in response.json()["detail"]
    assert "GEMINI_API_KEY" not in response.text
    assert network == {"resolve": [], "fetch": []}


async def test_a_bad_body_is_422(sessionmaker_for_test, network):
    async with client_for(sessionmaker_for_test) as client:
        spaces = await client.post(URL, json={"url": "   "})
        long = await client.post(URL, json={"url": "x" * 2001})
        empty = await client.post(URL, json={"url": MULTI, "colour": ""})
        long_colour = await client.post(URL, json={"url": MULTI, "colour": "c" * 201})
        missing = await client.post(URL, json={})
    assert [r.status_code for r in (spaces, long, empty, long_colour, missing)] == [
        422
    ] * 5
    assert network["resolve"] == []


async def test_a_refused_link_says_why_and_calls_nothing_else(
    sessionmaker_for_test, network
):
    provider = FakeProvider()
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": REFUSED})
    body = response.json()
    assert response.status_code == 200, response.text
    assert body["state"] == "refused"
    assert "robots.txt" in body["message"]
    assert "kept as typed" not in body["message"]
    assert body["url"] == REFUSED
    assert (body["title"], body["piece"], body["colour"]) == (None, None, None)
    assert (body["colours"], body["fits"]) == ([], [])
    assert network["fetch"] == [] and provider.calls == []


async def test_a_colour_the_product_does_not_offer_is_422(
    sessionmaker_for_test, network
):
    provider = FakeProvider()
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": MULTI, "colour": "999"})
    assert response.status_code == 422
    assert response.json()["detail"] == "That color is not one this link offers"
    assert network["fetch"] == [] and provider.calls == []


async def test_the_first_colour_with_an_image_is_judged(
    sessionmaker_for_test, monkeypatch
):
    async def any_photo(url):
        return jpeg(1600, 1200)

    network = install_network(monkeypatch, photo=any_photo)
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": NOIMG})
    body = response.json()
    assert response.status_code == 200, response.text
    colours = [(c["external_id"], c["image_url"]) for c in body["colours"]]
    assert colours[0][1] is None  # the first colour has no photo
    assert body["state"] == "read"
    assert body["colour"] == colours[1][0]
    assert network["fetch"] == [colours[1][1]]


async def test_a_named_colour_is_the_one_fetched(sessionmaker_for_test, monkeypatch):
    async def any_photo(url):
        return jpeg(1600, 1200)

    network = install_network(monkeypatch, photo=any_photo)
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": MULTI, "colour": "13"})
    body = response.json()
    assert response.status_code == 200, response.text
    assert body["state"] == "read"
    assert body["colour"] == "13"
    assert body["piece"]["color_name"] == "Blue"
    assert network["fetch"] == [BLUE]


async def test_a_colour_with_no_image_is_no_photo(sessionmaker_for_test, network):
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        first = (await client.post(URL, json={"url": NOIMG})).json()["colours"][0]
        response = await client.post(
            URL, json={"url": NOIMG, "colour": first["external_id"]}
        )
    body = response.json()
    assert response.status_code == 200
    assert body["state"] == "no_photo"
    assert body["message"].startswith("Could not read the photo: ")
    assert (body["piece"], body["fits"], body["weather"]) == (None, [], None)
    assert body["colour"] == first["external_id"]
    assert body["message"] == "Could not read the photo: this color has no picture"
    assert body["photo"] is None
    assert provider.calls == []


async def test_a_product_with_no_colours_says_so_not_that_a_colour_has_no_picture(
    sessionmaker_for_test, network
):
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        body = (await client.post(URL, json={"url": NOCOLOUR})).json()
    assert body["state"] == "no_photo"
    assert body["colour"] is None
    assert body["message"] == "Could not read the photo: this link lists no color"
    assert body["photo"] is None
    assert provider.calls == []


async def test_a_malformed_product_link_is_refused_not_500(
    sessionmaker_for_test, monkeypatch
):
    monkeypatch.setattr(closet_fitcheck_routes, "resolve", cr.resolve)
    async with client_for(sessionmaker_for_test, FakeProvider()) as client:
        response = await client.post(URL, json={"url": "https://[bad"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["state"] == "refused"
    assert body["message"] == "That is not a link that can be read"


async def test_a_photo_host_that_cannot_be_encoded_is_no_photo_not_500(
    sessionmaker_for_test, monkeypatch
):
    monkeypatch.setattr(closet_fitcheck_routes, "fetch_image", fetch_image)
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": BADHOST})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["state"] == "no_photo"
    assert body["message"] == (
        "Could not read the photo: the store's photo could not be fetched"
    )
    assert provider.calls == []


async def test_a_photo_that_cannot_be_fetched_is_no_photo_in_fixed_words(
    sessionmaker_for_test, network, caplog
):
    async with client_for(sessionmaker_for_test, FakeProvider()) as client:
        response = await client.post(URL, json={"url": MULTI, "colour": "13"})
    body = response.json()
    assert response.status_code == 200
    assert body["state"] == "no_photo"
    assert body["message"] == (
        "Could not read the photo: the store's photo could not be fetched"
    )
    assert "404" not in body["message"]
    assert body["photo"] is None
    # The original text and the host are logged, never the path.
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "the store answered 404" in logged and "cdn.test" in logged
    assert "blue.jpg" not in logged
    assert (body["piece"], body["fits"]) == (None, [])
    assert [c["title"] for c in body["colours"]] == ["Red", "Blue"]
    assert body["colour"] == "13"


async def test_an_image_that_cannot_be_decoded_is_no_photo(
    sessionmaker_for_test, monkeypatch
):
    async def junk(url):
        return b"this is not an image"

    install_network(monkeypatch, photo=junk)
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": MULTI})
    body = response.json()
    assert response.status_code == 200
    assert body["state"] == "no_photo"
    assert body["message"] == (
        "Could not read the photo: the store's photo could not be read"
    )
    assert "Traceback" not in body["message"]
    assert body["photo"] is None
    assert (body["piece"], body["fits"]) == (None, [])
    assert provider.calls == []


@pytest.mark.parametrize(
    "answer, expected",
    [
        (LLMError("GEMINI_API_KEY is not set"), "no model key is set"),
        (LLMError("request timed out after 150s"), "did not answer in time"),
        ({"items": []}, "couldn’t tell what the photo shows"),
        ({"nonsense": True}, "couldn’t tell what the photo shows"),
        (tagged(category="spaceship"), "couldn’t tell what the photo shows"),
        (tagged(warmth=None), "couldn’t judge its warmth or formality"),
        (tagged(formality=None), "couldn’t judge its warmth or formality"),
    ],
)
async def test_a_tag_that_fails_or_is_unusable_is_no_photo(
    sessionmaker_for_test, answer, expected
):
    async with client_for(sessionmaker_for_test, FakeProvider(answer)) as client:
        response = await client.post(URL, json={"url": MULTI})
    body = response.json()
    assert response.status_code == 200, response.text
    assert body["state"] == "no_photo"
    assert body["message"].startswith("Could not read the photo: ")
    assert expected in body["message"]
    assert "GEMINI_API_KEY" not in body["message"]
    assert body["photo"].startswith("data:image/webp;base64,")  # the decode worked
    assert (body["piece"], body["fits"], body["weather"]) == (None, [], None)
    assert body["colour"] == "11"


def _bad_redirect(request):
    return httpx2.Response(302, headers={"location": "https://[bad"})


@pytest.mark.parametrize(
    "address, handler",
    [
        ("https://exa☃mple.test/a.jpg", lambda r: httpx2.Response(200)),
        ("https://img.example.test/a.jpg", _bad_redirect),
    ],
)
async def test_a_malformed_image_address_or_redirect_is_no_photo_not_500(
    sessionmaker_for_test, monkeypatch, address, handler
):
    """Gemini finding 2: the guard's own parsers raise on a malformed address
    or `Location`; both are the owner's sentence, never a 500."""

    async def public(host):
        return ["93.184.216.34"]

    got: list[str] = []

    async def guarded(url, **_):
        got.append(url)
        async with httpx2.AsyncClient(transport=httpx2.MockTransport(handler)) as http:
            return await fetch_image(
                address, client=http, resolver=public, throttle=None
            )

    monkeypatch.setattr(closet_fitcheck_routes, "fetch_image", guarded)
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        response = await client.post(URL, json={"url": MULTI})
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "no_photo"
    assert response.json()["message"].endswith("could not be fetched")
    # The chosen colour's image address is what the route hands the fetcher.
    assert got == [RED]


async def test_a_malformed_product_host_is_refused_by_the_real_resolver(
    sessionmaker_for_test, monkeypatch
):
    monkeypatch.setattr(closet_fitcheck_routes, "resolve", cr.resolve)
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": "https://a..b.com/products/x"})
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "refused"
    assert provider.calls == []


async def test_a_third_concurrent_fit_check_is_429_before_any_network(
    sessionmaker_for_test, monkeypatch
):
    release = asyncio.Event()
    started = 0
    both = asyncio.Event()

    async def slow_photo(url):
        nonlocal started
        started += 1
        if started == closet_fitcheck_routes.MAX_IN_FLIGHT:
            both.set()
        await release.wait()
        return jpeg(1600, 1200)

    network = install_network(monkeypatch, photo=slow_photo)
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        first = asyncio.create_task(client.post(URL, json={"url": MULTI}))
        second = asyncio.create_task(client.post(URL, json={"url": MULTI}))
        await asyncio.wait_for(both.wait(), 10)
        seen = len(network["resolve"])
        third = await client.post(URL, json={"url": MULTI})
        assert third.status_code == 429
        assert third.json()["detail"] == (
            "A fit check is already running; try again in a moment"
        )
        assert len(network["resolve"]) == seen  # no network for the refused one
        release.set()
        assert (await first).status_code == 200
        assert (await second).status_code == 200
        # The slots were freed: a later request runs.
        assert (await client.post(URL, json={"url": MULTI})).status_code == 200


async def test_a_failed_fit_check_frees_its_slot(sessionmaker_for_test, monkeypatch):
    async def boom(url):
        raise RuntimeError("unexpected")

    install_network(monkeypatch, photo=boom)
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        for _ in range(closet_fitcheck_routes.MAX_IN_FLIGHT + 1):
            with pytest.raises(RuntimeError):
                await client.post(URL, json={"url": MULTI})


async def test_decodes_never_overlap(sessionmaker_for_test, monkeypatch):
    live = 0
    peak = 0
    lock = threading.Lock()

    def slow_thumbnail(data, max_pixels=None):
        nonlocal live, peak
        with lock:
            live += 1
            peak = max(peak, live)
        time.sleep(0.15)
        with lock:
            live -= 1
        return closet_images.make_thumbnail(data, max_pixels or 16_000_000)

    monkeypatch.setattr(closet_fitcheck_routes, "make_thumbnail", slow_thumbnail)
    # A semaphore made on this test's loop (the module one binds to the first
    # loop that contends for it).
    monkeypatch.setattr(closet_fitcheck_routes, "_DECODE", asyncio.Semaphore(1))
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        results = await asyncio.gather(
            client.post(URL, json={"url": MULTI}),
            client.post(URL, json={"url": MULTI}),
        )
    assert [r.status_code for r in results] == [200, 200]
    assert peak == 1


async def test_a_photo_above_the_remote_pixel_cap_is_no_photo(
    sessionmaker_for_test, monkeypatch
):
    async def big(url):
        return jpeg(1600, 1200)  # 1.92 MP

    install_network(monkeypatch, photo=big)
    monkeypatch.setattr(closet_fitcheck_routes, "REMOTE_MAX_PIXELS", 1_000_000)
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        body = (await client.post(URL, json={"url": MULTI})).json()
    assert body["state"] == "no_photo"
    assert body["message"] == (
        "Could not read the photo: the store's photo could not be read"
    )
    assert provider.calls == []


async def test_a_tagged_photo_is_read_with_the_stores_title_and_colour(
    sessionmaker_for_test, network
):
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": MULTI})
    body = response.json()
    assert response.status_code == 200, response.text
    assert body["state"] == "read"
    assert body["message"] is None
    assert (body["title"], body["brand"], body["url"]) == ("Test Crew", "Acme", MULTI)
    assert [c["external_id"] for c in body["colours"]] == ["11", "13"]
    assert body["colour"] == "11"
    piece = body["piece"]
    assert piece["name"] == "Test Crew"  # the store's title, not the model's
    assert piece["color_name"] == "Red"
    assert piece["primary_color"] == "red"  # the store's family, not "green"
    assert (piece["category"], piece["warmth"], piece["formality"]) == ("top", 2, 3)
    assert piece["primary_hex"] == "#336633"  # the store gives no hex
    assert body["weather"]["low"] == body["weather"]["high"] == 74
    assert [f["occasion"] for f in body["fits"]] == ["office", "weekend"]
    assert network["fetch"] == [RED]
    assert len(provider.calls) == 1 and provider.calls[0][1] == 1


def _decoded(photo: str) -> bytes:
    prefix = "data:image/webp;base64,"
    assert photo.startswith(prefix)
    return base64.b64decode(photo[len(prefix) :], validate=True)


async def test_a_read_answers_a_small_webp_photo(sessionmaker_for_test, network):
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        body = (await client.post(URL, json={"url": MULTI})).json()
    assert body["state"] == "read"
    assert len(body["photo"]) <= closet_fitcheck_routes.FIT_PHOTO_MAX_BYTES * 2
    raw = _decoded(body["photo"])
    assert len(raw) <= 24_000
    with PILImage.open(io.BytesIO(raw)) as image:
        assert image.format == "WEBP"
        assert image.size == (240, 180)


async def test_a_failed_shrink_answers_read_with_no_photo(
    sessionmaker_for_test, monkeypatch, caplog
):
    def boom(*_args, **_kwargs):
        raise ValueError("secret/path/detail")

    monkeypatch.setattr(closet_fitcheck_routes.closet_images, "resize_webp", boom)
    caplog.set_level("WARNING")
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        response = await client.post(URL, json={"url": MULTI})
    assert response.status_code == 200
    body = response.json()
    assert body["state"] == "read"
    assert body["photo"] is None
    assert any("shrink failed" in r.getMessage() for r in caplog.records)
    assert not any("secret/path" in r.getMessage() for r in caplog.records)


async def test_a_photo_over_the_byte_cap_is_sent_as_null(
    sessionmaker_for_test, monkeypatch, caplog
):
    monkeypatch.setattr(closet_fitcheck_routes, "FIT_PHOTO_MAX_BYTES", 10)
    caplog.set_level("INFO")
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        body = (await client.post(URL, json={"url": MULTI})).json()
    assert body["state"] == "read"
    assert body["photo"] is None
    assert any("photo not sent" in r.getMessage() for r in caplog.records)


async def test_a_refused_link_has_no_photo(sessionmaker_for_test, network):
    async with client_for(sessionmaker_for_test, FakeProvider()) as client:
        body = (await client.post(URL, json={"url": REFUSED})).json()
    assert (body["state"], body["photo"]) == ("refused", None)


async def test_a_store_colour_that_names_no_family_keeps_the_models(
    sessionmaker_for_test, network
):
    """`Cocoa` from the product's own title suffix names no family, so the
    model's stays."""
    assert colour_family("Cocoa") is None  # the precondition: no family
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        body = (await client.post(URL, json={"url": PIPE})).json()
    assert body["state"] == "read"
    assert body["piece"]["color_name"] == "Cocoa"
    assert body["piece"]["primary_color"] == "green"


async def test_a_recorded_product_reads_with_its_own_colours(
    sessionmaker_for_test, network
):
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        body = (await client.post(URL, json={"url": DUER})).json()
    assert body["state"] == "read"
    assert body["piece"]["name"] == body["title"]
    assert body["colours"] and network["fetch"] == [body["colours"][0]["image_url"]]


async def test_the_route_writes_nothing(sessionmaker_for_test):
    async def counts():
        async with sessionmaker_for_test() as session:
            return [
                await session.scalar(select(func.count()).select_from(model))
                for model in (Garment, GarmentProduct, IntakeEntry, OutfitPlan)
            ]

    before = await counts()
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        assert (await client.post(URL, json={"url": MULTI})).json()["state"] == "read"
        assert (await client.post(URL, json={"url": REFUSED})).status_code == 200
    assert await counts() == before


async def test_each_band_middle_sits_inside_its_warmth_band():
    middle = closet_fitcheck_routes.BAND_MIDDLE
    assert {warmth: closet.warmth_for(temp) for warmth, temp in middle.items()} == {
        warmth: warmth for warmth in middle
    }


# --- the Fits block ----------------------------------------------------------

DAY = date(2026, 12, 11)


async def add(factory, name, category, warmth=2, formality=3, **fields):
    """A SYNTHETIC active garment."""
    async with factory() as session:
        row = Garment(
            name=name,
            category=GarmentCategory(category),
            warmth=warmth,
            formality=formality,
            seasons=[],
            tag_attempts=0,
            **{"status": GarmentStatus.ACTIVE, **fields},
        )
        session.add(row)
        await session.commit()
        return str(row.id)


async def closet_of(factory, tops=3, bottoms=3, shoes=3):
    ids = {}
    for category, count in (("top", tops), ("bottom", bottoms), ("shoes", shoes)):
        for n in range(count):
            name = f"{category} {n}"
            ids[name] = await add(factory, name, category)
    return ids


async def check(factory, attributes=None, url=MULTI):
    async with client_for(
        factory, FakeProvider(tagged(**(attributes or {}))), today=lambda: DAY
    ) as client:
        response = await client.post(URL, json={"url": url})
    assert response.status_code == 200, response.text
    return response.json()


def fit(body, occasion):
    return next(f for f in body["fits"] if f["occasion"] == occasion)


def counts(f):
    return {p["slot"]: p["count"] for p in f["pairs"]}


async def test_occasions_are_most_frequent_first_then_week_order(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        session.add(
            ClosetProfile(
                id=1,
                sizes={},
                weekly_occasions=["weekend", "office", "wfh", "office", "wfh", "date"],
            )
        )
        await session.commit()
    body = await check(sessionmaker_for_test, {"formality": 2})
    assert [f["occasion"] for f in body["fits"]] == ["office", "wfh", "weekend"]


async def test_occasions_are_filtered_by_formality(sessionmaker_for_test):
    body = await check(sessionmaker_for_test, {"formality": 1})
    # The default week is office x5, weekend x2: only weekend takes a 1.
    assert [f["occasion"] for f in body["fits"]] == ["weekend"]


async def test_a_formality_that_fits_nothing_says_so(sessionmaker_for_test):
    body = await check(sessionmaker_for_test, {"formality": 5})
    assert body["state"] == "read"
    assert body["fits"] == []
    assert "fits none of the usual occasions" in body["message"]


async def test_weather_echoes_the_typed_read(sessionmaker_for_test):
    body = await check(sessionmaker_for_test, {"warmth": 4})
    weather = body["weather"]
    assert (weather["low"], weather["high"]) == (47, 47)
    assert weather["sentence"]


async def test_pairs_count_the_whole_pool_and_skip_its_own_slot(
    sessionmaker_for_test,
):
    await closet_of(sessionmaker_for_test, tops=2, bottoms=14, shoes=1)
    body = await check(sessionmaker_for_test)
    office = fit(body, "office")
    assert [p["slot"] for p in office["pairs"]] == ["bottom", "shoes"]
    assert counts(office) == {"bottom": 14, "shoes": 1}
    assert office["pairs"][1]["relaxed"] == []


async def test_a_thin_slot_reports_the_steps_it_relaxed(sessionmaker_for_test):
    await closet_of(sessionmaker_for_test, tops=1, bottoms=3, shoes=0)
    for n in range(3):
        await add(sessionmaker_for_test, f"dress shoes {n}", "shoes", formality=5)
    body = await check(sessionmaker_for_test)
    shoes = next(p for p in fit(body, "office")["pairs"] if p["slot"] == "shoes")
    assert shoes["count"] == 3
    assert shoes["relaxed"] == ["formality"]


async def test_an_outer_piece_lists_all_three_core_slots(sessionmaker_for_test):
    await closet_of(sessionmaker_for_test)
    body = await check(sessionmaker_for_test, {"category": "outer", "warmth": 4})
    assert [p["slot"] for p in fit(body, "office")["pairs"]] == [
        "top",
        "bottom",
        "shoes",
    ]


async def test_the_day_is_neutral_hampers_and_repeats_still_count(
    sessionmaker_for_test,
):
    await add(sessionmaker_for_test, "stamped", "bottom", in_hamper_since=DAY)
    derived = await add(sessionmaker_for_test, "worn out", "bottom")
    async with sessionmaker_for_test() as session:
        row = await session.get(ClosetProfile, 1)
        if row is None:
            row = ClosetProfile(id=1, sizes={})
            session.add(row)
        row.wears_before_wash = {"bottom": 1}
        session.add(
            Wear(garment_id=uuid.UUID(derived), worn_on=DAY - timedelta(days=40))
        )
        await session.commit()
    worn = await add(sessionmaker_for_test, "worn yesterday", "top")
    async with sessionmaker_for_test() as session:
        session.add(Wear(garment_id=uuid.UUID(worn), worn_on=DAY - timedelta(days=1)))
        session.add(
            GarmentFeedback(
                garment_id=uuid.UUID(worn),
                kind=GarmentFeedbackKind.NOT_TODAY,
                day=DAY,
            )
        )
        await session.commit()
    await add(sessionmaker_for_test, "plain bottom", "bottom")
    body = await check(sessionmaker_for_test, {"category": "outer", "warmth": 2})
    office = fit(body, "office")
    assert counts(office)["bottom"] == 3
    assert counts(office)["top"] == 1


async def test_never_for_occasion_excludes_for_that_occasion_only(
    sessionmaker_for_test,
):
    ids = await closet_of(sessionmaker_for_test, tops=1, bottoms=1, shoes=1)
    async with sessionmaker_for_test() as session:
        session.add_all(
            [
                GarmentFeedback(
                    garment_id=uuid.UUID(ids["bottom 0"]),
                    kind=GarmentFeedbackKind.NEVER_FOR_OCCASION,
                    occasion="office",
                )
            ]
        )
        await session.commit()
    body = await check(sessionmaker_for_test, {"formality": 2})
    assert counts(fit(body, "office"))["bottom"] == 0
    assert counts(fit(body, "weekend"))["bottom"] == 1


async def test_outfits_hold_the_piece_and_every_core_slot(sessionmaker_for_test):
    await closet_of(sessionmaker_for_test, tops=1, bottoms=4, shoes=4)
    body = await check(sessionmaker_for_test)
    outfits = fit(body, "office")["outfits"]
    assert 1 <= len(outfits) <= 3
    for outfit in outfits:
        slots = [g["slot"] for g in outfit["garments"]]
        assert {"top", "bottom", "shoes"} <= set(slots)
        mine = next(g for g in outfit["garments"] if g["slot"] == "top")
        assert mine["transient"] is True
        assert mine["name"] == body["title"]
        assert outfit["reason"] == f"Built around the {body['title']}."
        assert "photo" not in outfit["reason"]


async def test_a_closet_without_shoes_has_no_outfits(sessionmaker_for_test):
    await closet_of(sessionmaker_for_test, shoes=0)
    body = await check(sessionmaker_for_test)
    office = fit(body, "office")
    assert office["outfits"] == []
    assert counts(office)["shoes"] == 0


# --- the overlap block -------------------------------------------------------


async def red_top(factory, name, **fields):
    """A SYNTHETIC red top at formality 3: the key MULTI's red photo reads as."""
    fields.setdefault("primary_color", "red")
    return await add(factory, name, "top", **fields)


async def test_two_alike_owned_warn_and_both_are_listed(sessionmaker_for_test):
    await red_top(sessionmaker_for_test, "red tee")
    await red_top(sessionmaker_for_test, "red polo", primary_color=" Red ")
    body = await check(sessionmaker_for_test)
    overlap = body["overlap"]
    assert overlap["key"] == {
        "category": "top",
        "primary_color": "red",
        "formality": 3,
    }
    assert (overlap["count"], overlap["warn"]) == (2, True)
    assert {p["name"] for p in overlap["pieces"]} == {"red tee", "red polo"}


async def test_one_alike_owned_does_not_warn(sessionmaker_for_test):
    await red_top(sessionmaker_for_test, "red tee")
    overlap = (await check(sessionmaker_for_test))["overlap"]
    assert (overlap["count"], overlap["warn"]) == (1, False)


async def test_a_different_formality_colour_or_category_is_not_alike(
    sessionmaker_for_test,
):
    await red_top(sessionmaker_for_test, "formal red", formality=4)
    await red_top(sessionmaker_for_test, "blue tee", primary_color="blue")
    await add(sessionmaker_for_test, "red pants", "bottom", primary_color="red")
    overlap = (await check(sessionmaker_for_test))["overlap"]
    assert (overlap["count"], overlap["pieces"]) == (0, [])
    assert overlap["key"]["primary_color"] == "red"


async def test_inactive_and_packed_pieces_are_not_counted(sessionmaker_for_test):
    await red_top(sessionmaker_for_test, "packed", status=GarmentStatus.PACKED)
    await red_top(sessionmaker_for_test, "gone", status=GarmentStatus.GONE)
    await red_top(sessionmaker_for_test, "listed", status=GarmentStatus.LISTED)
    assert (await check(sessionmaker_for_test))["overlap"]["count"] == 0


async def test_a_hamper_piece_is_owned_and_counted(sessionmaker_for_test):
    await red_top(sessionmaker_for_test, "washing", in_hamper_since=DAY)
    await red_top(sessionmaker_for_test, "folded")
    overlap = (await check(sessionmaker_for_test))["overlap"]
    assert (overlap["count"], overlap["warn"]) == (2, True)


async def test_the_stores_colour_decides_the_key(sessionmaker_for_test):
    """The model says green; the store's "Red" is the family that counts."""
    await red_top(sessionmaker_for_test, "red tee")
    await red_top(sessionmaker_for_test, "green tee", primary_color="green")
    body = await check(sessionmaker_for_test)
    assert body["piece"]["primary_color"] == "red"
    assert [p["name"] for p in body["overlap"]["pieces"]] == ["red tee"]


async def test_no_colour_means_no_key_and_no_guess(sessionmaker_for_test):
    await red_top(sessionmaker_for_test, "red tee")
    await red_top(sessionmaker_for_test, "red polo")
    body = await check(
        sessionmaker_for_test, {"primary_color": None, "primary_hex": None}, url=PIPE
    )
    assert body["state"] == "read" and body["piece"]["primary_color"] is None
    assert body["overlap"] == {"key": None, "count": 0, "warn": False, "pieces": []}


async def test_an_owned_piece_with_no_colour_is_not_matched(sessionmaker_for_test):
    await red_top(sessionmaker_for_test, "red tee")
    await red_top(sessionmaker_for_test, "plain tee", primary_color=None)
    body = await check(
        sessionmaker_for_test, {"primary_color": None, "primary_hex": None}, url=PIPE
    )
    assert body["overlap"]["count"] == 0
    assert body["overlap"]["pieces"] == []


async def test_a_padded_mixed_case_tag_colour_keys_as_lower_case(
    sessionmaker_for_test,
):
    await red_top(sessionmaker_for_test, "navy tee", primary_color="navy")
    await red_top(sessionmaker_for_test, "red tee")
    body = await check(sessionmaker_for_test, {"primary_color": " Navy "}, url=PIPE)
    assert body["overlap"]["key"]["primary_color"] == "navy"
    assert [p["name"] for p in body["overlap"]["pieces"]] == ["navy tee"]


async def test_owned_pieces_are_most_worn_first_with_their_photos(
    sessionmaker_for_test,
):
    quiet = await red_top(sessionmaker_for_test, "b quiet")
    older = await red_top(sessionmaker_for_test, "a older")
    recent = await red_top(sessionmaker_for_test, "c recent")
    busy = await red_top(sessionmaker_for_test, "d busy")
    async with sessionmaker_for_test() as session:
        for garment, days in ((older, (20,)), (recent, (2,)), (busy, (3, 4))):
            for ago in days:
                session.add(
                    Wear(
                        garment_id=uuid.UUID(garment),
                        worn_on=DAY - timedelta(days=ago),
                    )
                )
        session.add(
            GarmentImage(garment_id=uuid.UUID(busy), webp=b"RIFF", width=4, height=5)
        )
        await session.commit()
    pieces = (await check(sessionmaker_for_test))["overlap"]["pieces"]
    assert [p["id"] for p in pieces] == [busy, recent, older, quiet]
    assert pieces[0]["image"].startswith(f"/api/closet/garments/{busy}/image?v=")
    assert all(p["image"] is None for p in pieces[1:])


async def test_refused_and_no_photo_answer_no_overlap(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        refused = (await client.post(URL, json={"url": REFUSED})).json()
        no_photo = (await client.post(URL, json={"url": NOCOLOUR})).json()
    assert (refused["state"], refused["overlap"], refused["gap"]) == (
        "refused",
        None,
        None,
    )
    assert (no_photo["state"], no_photo["overlap"], no_photo["gap"]) == (
        "no_photo",
        None,
        None,
    )


# --- the gap block ----------------------------------------------------------


@pytest.mark.parametrize(
    ("slot", "warmth", "bands"),
    [
        ("mid", 5, ["under 35"]),
        ("mid", 4, ["under 35", "50-61"]),
        ("mid", 3, ["50-61", "62+"]),
        ("mid", 1, ["62+"]),
        ("outer", 4, ["35-49"]),
        ("outer", 5, ["under 35", "35-49"]),
        ("outer", 3, []),
        ("outer", 1, []),
        ("top", 2, ["35-49", "50-61"]),
        ("top", 3, ["under 35", "35-49"]),
        ("bottom", 3, ["35-49", "50-61"]),
        ("shoes", 1, ["62+"]),
        ("accessory", 3, []),
    ],
)
async def test_gap_bands_are_where_the_picker_asks_for_the_slot(slot, warmth, bands):
    assert closet_fitcheck_routes.gap_bands(slot, warmth) == bands


async def test_gap_bands_sweep_a_typical_swing_not_a_flat_day():
    # top reads the high: a flat low == high day would put a warmth-2 top in
    # 50-61 and up only; a typical swing carries a 35-49 morning into it.
    top = closet_fitcheck_routes.gap_bands("top", 2)
    assert "35-49" in top and "62+" not in top
    assert range(26, 32) == closet_fitcheck_routes.GAP_SWINGS


def stored(slots, *, low=40, occasion="office"):
    """A SYNTHETIC stored plan body with a funnel and a real forecast."""
    return {
        "occasion": occasion,
        "weather": {"low": low, "forecast": True},
        "funnel": {
            slot: {
                "total": 10,
                "stages": stages,
                "relaxed": [],
                "pool": 1,
                "short": True,
                "fixed": None,
            }
            for slot, stages in slots.items()
        },
    }


async def gap_days(
    factory, days, *, slot="bottom", occasion="office", low=40, cuts=None
):
    cuts = [{"rule": "season", "count": 2}] if cuts is None else cuts
    async with factory() as session:
        for n in days:
            session.add(
                OutfitPlan(
                    day=DAY - timedelta(days=n),
                    occasion=occasion,
                    bike=False,
                    body=stored({slot: cuts}, low=low, occasion=occasion),
                )
            )
        await session.commit()


BOTTOM = {"category": "bottom", "warmth": 4, "formality": 3}


async def test_a_piece_in_a_recurring_gap_fills_it(sessionmaker_for_test):
    await gap_days(sessionmaker_for_test, (1, 2))
    gap = (await check(sessionmaker_for_test, BOTTOM))["gap"]
    assert gap["bands"] == ["under 35", "35-49"]
    assert gap["plans_read"] == 2
    assert gap["fills"] is True
    assert [
        (m["occasion"], m["band"], m["count"], m["fills"]) for m in gap["matches"]
    ] == [("office", "35-49", 2, True)]
    assert gap["matches"][0]["top_stage"]["rule"] == "season"


async def test_a_piece_of_another_warmth_matches_no_gap(sessionmaker_for_test):
    await gap_days(sessionmaker_for_test, (1, 2))
    gap = (await check(sessionmaker_for_test, {**BOTTOM, "warmth": 2}))["gap"]
    assert (gap["fills"], gap["matches"]) == (False, [])


async def test_one_short_day_is_not_a_recurring_gap(sessionmaker_for_test):
    await gap_days(sessionmaker_for_test, (1,))
    gap = (await check(sessionmaker_for_test, BOTTOM))["gap"]
    assert (gap["fills"], gap["matches"]) == (False, [])


async def test_a_gap_in_another_slot_is_not_a_match(sessionmaker_for_test):
    await gap_days(sessionmaker_for_test, (1, 2), slot="top")
    assert (await check(sessionmaker_for_test, BOTTOM))["gap"]["matches"] == []


async def test_a_formality_the_occasion_does_not_take_fills_nothing(
    sessionmaker_for_test,
):
    await gap_days(sessionmaker_for_test, (1, 2))
    body = await check(sessionmaker_for_test, {**BOTTOM, "formality": 5})
    assert body["fits"] == []
    gap = body["gap"]
    assert gap["fills"] is False
    assert [(m["occasion"], m["fills"]) for m in gap["matches"]] == [("office", False)]


async def test_an_override_occasion_is_judged_on_its_own(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        session.add(
            ClosetProfile(id=1, sizes={}, weekly_occasions=["office", "weekend"])
        )
        await session.commit()
    await gap_days(sessionmaker_for_test, (1, 2), occasion="event")
    gap = (await check(sessionmaker_for_test, {**BOTTOM, "formality": 4}))["gap"]
    assert [(m["occasion"], m["fills"]) for m in gap["matches"]] == [("event", True)]
    assert gap["fills"] is True


async def test_a_gap_no_rule_cut_has_no_top_stage(sessionmaker_for_test):
    await gap_days(sessionmaker_for_test, (1, 2), cuts=[])
    gap = (await check(sessionmaker_for_test, BOTTOM))["gap"]
    assert gap["matches"][0]["top_stage"] is None


async def test_a_gap_ranked_below_tenth_is_still_found(sessionmaker_for_test):
    # Twelve other groups of 3 days each outrank it; this one has only 2.
    for n in range(12):
        await gap_days(
            sessionmaker_for_test,
            range(10 + n * 3, 13 + n * 3),
            slot="top",
            occasion=f"occ{n:02d}",
        )
    await gap_days(sessionmaker_for_test, (1, 2))
    gap = (await check(sessionmaker_for_test, BOTTOM))["gap"]
    assert [m["occasion"] for m in gap["matches"]] == ["office"]


async def test_a_broken_gap_read_answers_gap_null_and_keeps_the_rest(
    sessionmaker_for_test, monkeypatch
):
    async def broken(*args, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(closet_fitcheck_routes, "read_gaps", broken)
    body = await check(sessionmaker_for_test, BOTTOM)
    assert body["state"] == "read"
    assert body["gap"] is None
    assert body["overlap"] is not None
    assert "fits" in body


async def test_linen_in_a_cold_band_is_listed_but_does_not_fill(
    sessionmaker_for_test,
):
    # PIPE's title is "... in Linen | Cocoa": the piece is linen. 35-49 is
    # under the 50 degree linen cut, so the gap is matched and not filled.
    await gap_days(sessionmaker_for_test, (1, 2))
    gap = (await check(sessionmaker_for_test, BOTTOM, url=PIPE))["gap"]
    assert [(m["band"], m["fills"]) for m in gap["matches"]] == [("35-49", False)]
    assert gap["fills"] is False


async def test_several_recurring_gaps_are_ordered_and_any_fill_counts(
    sessionmaker_for_test,
):
    # A formality-4 warmth-4 bottom answers under 35 and 35-49. event (3-5)
    # takes it; weekend (1-3) does not.
    await gap_days(sessionmaker_for_test, (1, 2, 3), occasion="event", low=40)
    await gap_days(sessionmaker_for_test, (4, 5, 6), occasion="weekend", low=40)
    await gap_days(sessionmaker_for_test, (7, 8), occasion="event", low=20)
    await gap_days(sessionmaker_for_test, (9, 10), occasion="weekend", low=20)
    piece = {**BOTTOM, "formality": 4}
    async with sessionmaker_for_test() as session:
        session.add(
            ClosetProfile(id=1, sizes={}, weekly_occasions=["office", "weekend"])
        )
        await session.commit()
    gap = (await check(sessionmaker_for_test, piece))["gap"]
    assert [
        (m["occasion"], m["band"], m["count"], m["fills"]) for m in gap["matches"]
    ] == [
        ("event", "35-49", 3, True),
        ("weekend", "35-49", 3, False),
        ("event", "under 35", 2, True),
        ("weekend", "under 35", 2, False),
    ]
    assert gap["fills"] is True
