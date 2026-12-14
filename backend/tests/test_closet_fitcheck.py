"""The fit-check route (#842): a product link, its photo, one tag call.

Store answers are the recorded Marine Layer and Duer fixtures plus the
SYNTHETIC two-colour product, read by the real parsers; only the network
(`closet_fitcheck_routes.resolve` and `.fetch_image`) and the model are
replaced."""

from __future__ import annotations

import dataclasses
import json
from contextlib import asynccontextmanager
from pathlib import Path

import httpx2
import pytest
from fastapi import FastAPI
from httpx2 import ASGITransport, AsyncClient
from sqlalchemy import func, select
from starlette.middleware.sessions import SessionMiddleware

import closet
import closet_fitcheck_routes
import closet_resolver as cr
from closet_colors import colour_family
from closet_fitcheck_routes import create_closet_fitcheck_router
from intake.seed_image import ImageFetchError, fetch_image
from llm import LLMError
from models import Garment, GarmentProduct, IntakeEntry, OutfitPlan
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
async def client_for(factory, provider=None, signed_in=True, provider_factory=None):
    app = FastAPI()
    app.include_router(
        create_closet_fitcheck_router(
            factory,
            provider_factory=provider_factory
            or (lambda: provider if provider is not None else FakeProvider()),
        )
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
    app.include_router(create_closet_fitcheck_router(sessionmaker_for_test))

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


async def test_a_named_colour_is_the_one_fetched(sessionmaker_for_test, network):
    provider = FakeProvider(tagged())
    async with client_for(sessionmaker_for_test, provider) as client:
        response = await client.post(URL, json={"url": MULTI, "colour": "13"})
    assert response.status_code == 200
    assert response.json()["colour"] == "13"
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
    assert provider.calls == []


async def test_a_photo_that_cannot_be_fetched_is_no_photo(
    sessionmaker_for_test, network
):
    async with client_for(sessionmaker_for_test, FakeProvider()) as client:
        response = await client.post(URL, json={"url": MULTI, "colour": "13"})
    body = response.json()
    assert response.status_code == 200
    assert body["state"] == "no_photo"
    assert body["message"] == "Could not read the photo: the store answered 404"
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
    assert body["message"].startswith("Could not read the photo: ")
    assert "Traceback" not in body["message"]
    assert (body["piece"], body["fits"]) == (None, [])
    assert provider.calls == []


@pytest.mark.parametrize(
    "answer, expected",
    [
        (LLMError("GEMINI_API_KEY is not set"), "No model key is set"),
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

    async def guarded(url, **_):
        async with httpx2.AsyncClient(transport=httpx2.MockTransport(handler)) as http:
            return await fetch_image(
                address, client=http, resolver=public, throttle=None
            )

    monkeypatch.setattr(closet_fitcheck_routes, "fetch_image", guarded)
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        response = await client.post(URL, json={"url": MULTI})
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "no_photo"
    assert "not a valid URL" in response.json()["message"]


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
    # The Fits block (Task 2) fills these; Task 1 answers them empty.
    assert (body["fits"], body["weather"]) == ([], None)
    assert network["fetch"] == [RED]
    assert len(provider.calls) == 1 and provider.calls[0][1] == 1


async def test_a_store_colour_that_names_no_family_keeps_the_models(
    sessionmaker_for_test, network
):
    """`Cocoa` from the product's own title suffix, a family the keyword
    table may or may not know: whichever it answers, the route agrees."""
    family = colour_family("Cocoa")
    async with client_for(sessionmaker_for_test, FakeProvider(tagged())) as client:
        body = (await client.post(URL, json={"url": PIPE})).json()
    assert body["state"] == "read"
    assert body["piece"]["color_name"] == "Cocoa"
    assert body["piece"]["primary_color"] == (family or "green")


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
    """The Fits block (Task 2) judges a piece in `BAND_MIDDLE[warmth]`."""
    middle = {1: 85, 2: 74, 3: 61, 4: 47, 5: 30}
    assert {warmth: closet.warmth_for(temp) for warmth, temp in middle.items()} == {
        warmth: warmth for warmth in middle
    }
