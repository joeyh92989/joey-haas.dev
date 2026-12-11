"""Price paid (#838): `garments.paid`, and `product_price` beside it on GarmentOut."""

import uuid

import pytest
from sqlalchemy import event, select

from models import Garment, GarmentProduct, GarmentProductSource
from tests.test_closet_routes import _garment, client_for

pytestmark = pytest.mark.asyncio


async def _product(factory, garment, price):
    async with factory() as session:
        session.add(
            GarmentProduct(
                garment_id=garment.id, source=GarmentProductSource.LINK, price=price
            )
        )
        await session.commit()


async def test_create_with_paid_answers_a_decimal_string(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post(
            "/api/closet/garments", json={"name": "Tee", "paid": "12.50"}
        )
    assert answer.status_code == 201
    body = answer.json()
    assert body["paid"] == "12.50"
    assert body["product_price"] is None


async def test_create_without_paid_is_null(sessionmaker_for_test):
    async with client_for(sessionmaker_for_test) as client:
        answer = await client.post("/api/closet/garments", json={"name": "Tee"})
    assert answer.json()["paid"] is None


async def test_patch_sets_then_clears_paid(sessionmaker_for_test):
    row = await _garment(sessionmaker_for_test, name="Tee")
    url = f"/api/closet/garments/{row.id}"
    async with client_for(sessionmaker_for_test) as client:
        set_ = await client.patch(url, json={"paid": "30"})
        omitted = await client.patch(url, json={"notes": "x"})
        cleared = await client.patch(url, json={"paid": None})
    assert set_.json()["paid"] == "30.00"
    assert omitted.json()["paid"] == "30.00"  # an omitted field is left alone
    assert cleared.json()["paid"] is None


async def test_paid_accepts_a_json_number_and_the_bounds(sessionmaker_for_test):
    row = await _garment(sessionmaker_for_test, name="Tee")
    url = f"/api/closet/garments/{row.id}"
    async with client_for(sessionmaker_for_test) as client:
        zero = await client.patch(url, json={"paid": 0})
        top = await client.patch(url, json={"paid": "999999.99"})
    assert zero.json()["paid"] == "0.00"
    assert top.json()["paid"] == "999999.99"


@pytest.mark.parametrize(
    "bad", ["-1", "-0.01", "12.345", "1000000", "1000000.00", "abc"]
)
async def test_paid_is_validated(sessionmaker_for_test, bad):
    row = await _garment(sessionmaker_for_test, name="Tee")
    async with client_for(sessionmaker_for_test) as client:
        patched = await client.patch(
            f"/api/closet/garments/{row.id}", json={"paid": bad}
        )
        created = await client.post("/api/closet/garments", json={"paid": bad})
    assert patched.status_code == created.status_code == 422
    async with sessionmaker_for_test() as session:
        assert (await session.get(Garment, row.id)).paid is None


async def test_list_and_detail_carry_paid_and_the_product_price(sessionmaker_for_test):
    priced = await _garment(sessionmaker_for_test, name="With product")
    await _product(sessionmaker_for_test, priced, "40.00")
    bare = await _garment(sessionmaker_for_test, name="No product", paid="9.99")
    async with client_for(sessionmaker_for_test) as client:
        listed = (await client.get("/api/closet/garments")).json()["garments"]
        detail = (await client.get(f"/api/closet/garments/{priced.id}")).json()
        detail_bare = (await client.get(f"/api/closet/garments/{bare.id}")).json()
    by_name = {g["name"]: g for g in listed}
    assert by_name["With product"]["product_price"] == "40.00"
    assert by_name["With product"]["paid"] is None
    assert by_name["No product"]["product_price"] is None
    assert by_name["No product"]["paid"] == "9.99"
    assert detail["product_price"] == "40.00"
    assert detail_bare["product_price"] is None
    assert detail_bare["paid"] == "9.99"


async def test_a_product_without_a_price_reads_null(sessionmaker_for_test):
    row = await _garment(sessionmaker_for_test, name="Tee")
    await _product(sessionmaker_for_test, row, None)
    async with client_for(sessionmaker_for_test) as client:
        body = (await client.get(f"/api/closet/garments/{row.id}")).json()
    assert body["product_price"] is None


async def test_the_list_reads_prices_in_one_query_whatever_its_size(
    sessionmaker_for_test,
):
    async def statements_for(count):
        for n in range(count):
            row = await _garment(sessionmaker_for_test, name=f"Piece {n}")
            await _product(sessionmaker_for_test, row, "10.00")
        seen: list[str] = []
        engine = sessionmaker_for_test.kw["bind"].sync_engine

        def record(conn, cursor, statement, *_):
            seen.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            async with client_for(sessionmaker_for_test) as client:
                assert (await client.get("/api/closet/garments")).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return len(seen)

    few = await statements_for(2)
    many = await statements_for(5)
    assert many == few
    async with sessionmaker_for_test() as session:
        assert len((await session.scalars(select(GarmentProduct))).all()) == 7


async def test_the_review_deck_carries_the_product_price(sessionmaker_for_test):
    from tests.test_closet_review import client_for as review_client
    from tests.test_closet_review import seed

    ids = await seed(sessionmaker_for_test)
    async with sessionmaker_for_test() as session:
        session.add(
            GarmentProduct(
                garment_id=uuid.UUID(str(ids["never worn"])),
                source=GarmentProductSource.LINK,
                price="55.00",
            )
        )
        await session.commit()
    async with review_client(sessionmaker_for_test) as client:
        body = (await client.get("/api/closet/review")).json()
    by_name = {c["garment"]["name"]: c["garment"] for c in body["deck"]}
    assert by_name["never worn"]["product_price"] == "55.00"
    assert by_name["linen shirt"]["product_price"] is None
