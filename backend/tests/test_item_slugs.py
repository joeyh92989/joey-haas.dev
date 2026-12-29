"""Readable item URLs (#479): the generator, the insert paths and the lookup."""

import os
import re
import uuid
from datetime import date
from pathlib import Path

import pytest
from sqlalchemy import select

import item_slugs
from analytics.routes import public_path_filter
from models import Item, ItemStatus, ItemType
from tests.test_items_bulk import _item
from tests.test_items_bulk import client_for as items_client
from tests.test_public import client_for as public_client
from tests.volume_seed import seed_volumes

BACKEND = Path(__file__).resolve().parent.parent


# --- slugify ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("Catherine: Full Body", "catherine-full-body"),
        ("Pokémon Red", "pokemon-red"),
        ("Baldur's Gate 3", "baldurs-gate-3"),
        ("  Spaced   Out  ", "spaced-out"),
        ("Half-Life 2", "half-life-2"),
        ("Ōkami HD", "okami-hd"),
        ("Saga #1: Vol. 2", "saga-1-vol-2"),
    ],
)
def test_slugify_makes_lowercase_ascii_words(title, expected):
    assert item_slugs.slugify(title, "game") == expected
    assert item_slugs.SLUG_SHAPE.fullmatch(expected)


@pytest.mark.parametrize("title", ["???", "", "   ", "🎮", None, "日本語"])
def test_a_title_with_nothing_usable_falls_back_to_the_kind(title):
    assert item_slugs.slugify(title, "game") == "game"
    assert item_slugs.slugify(title, "board_game") == "board-game"


def test_a_long_title_is_cut_at_a_hyphen():
    slug = item_slugs.slugify("word " * 40, "game")
    assert len(slug) <= item_slugs.MAX_LENGTH
    assert not slug.endswith("-")
    assert set(slug.split("-")) == {"word"}


def test_unique_slug_is_bare_when_free_and_suffixed_when_taken():
    one, two = uuid.uuid4(), uuid.uuid4()
    assert item_slugs.unique_slug("Dune", "movie", one, lambda c: False) == "dune"
    taken = {"dune"}
    second = item_slugs.unique_slug("Dune", "movie", two, taken.__contains__)
    assert second == f"dune-{two.hex[:6]}"


def test_unique_slug_lengthens_the_suffix_when_that_is_taken_too():
    item = uuid.uuid4()
    taken = {"dune", f"dune-{item.hex[:6]}"}
    assert (
        item_slugs.unique_slug("Dune", "movie", item, taken.__contains__)
        == f"dune-{item.hex[:8]}"
    )


@pytest.mark.parametrize("title", sorted(item_slugs.RESERVED - {"feed-xml"}))
def test_a_reserved_page_name_is_suffixed(title):
    item = uuid.uuid4()
    slug = item_slugs.unique_slug(title.title(), "game", item, lambda c: False)
    assert slug == f"{title}-{item.hex[:6]}"


def test_a_game_called_taste_does_not_take_the_taste_match_route():
    item = uuid.uuid4()
    slug = item_slugs.unique_slug("Taste", "game", item, lambda c: False)
    assert slug == f"taste-{item.hex[:6]}"


def test_a_game_called_closet_does_not_take_the_closet_sandbox_route():
    item = uuid.uuid4()
    slug = item_slugs.unique_slug("Closet", "game", item, lambda c: False)
    assert slug == f"closet-{item.hex[:6]}"


def test_a_title_that_is_a_uuid_never_becomes_a_uuid_shaped_slug():
    item = uuid.uuid4()
    other = str(uuid.uuid4())
    slug = item_slugs.unique_slug(other, "game", item, lambda c: False)
    assert not item_slugs.is_id(slug)


def test_backfill_gives_the_oldest_row_the_bare_slug():
    a, b, c = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    out = item_slugs.backfill(
        [(a, "Dune", "movie"), (b, "Dune", "movie"), (c, "???", "game")]
    )
    assert out[a] == "dune"
    assert out[b] == f"dune-{b.hex[:6]}"
    assert out[c] == "game"
    assert len(set(out.values())) == 3


def test_is_id_tells_a_uuid_from_a_slug():
    assert item_slugs.is_id(str(uuid.uuid4()))
    assert not item_slugs.is_id("catherine-full-body")


# --- every insert path fills the slug ---------------------------------------


@pytest.mark.asyncio
async def test_an_orm_insert_gets_a_slug_and_same_title_rows_in_one_flush_differ(
    sessionmaker_for_test,
):
    async with sessionmaker_for_test() as session:
        rows = [
            Item(type=ItemType.GAME, title="Celeste", status=ItemStatus.BACKLOG),
            Item(type=ItemType.GAME, title="Celeste", status=ItemStatus.BACKLOG),
            Item(type=ItemType.MOVIE, title="Celeste", status=ItemStatus.BACKLOG),
        ]
        session.add_all(rows)
        await session.commit()
        slugs = [row.slug for row in rows]
    assert all(slugs)
    assert len(set(slugs)) == 3
    assert "celeste" in slugs


@pytest.mark.asyncio
async def test_a_later_insert_does_not_take_an_existing_slug(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        first = Item(type=ItemType.GAME, title="Hades", status=ItemStatus.BACKLOG)
        session.add(first)
        await session.commit()
    async with sessionmaker_for_test() as session:
        second = Item(type=ItemType.GAME, title="Hades", status=ItemStatus.BACKLOG)
        session.add(second)
        await session.commit()
        assert second.slug == f"hades-{second.id.hex[:6]}"
        assert first.slug == "hades"


@pytest.mark.asyncio
async def test_the_slug_stays_when_the_title_changes(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        item = Item(type=ItemType.GAME, title="Old Name", status=ItemStatus.BACKLOG)
        session.add(item)
        await session.commit()
        item.title = "New Name"
        await session.commit()
        await session.refresh(item)
        assert item.slug == "old-name"


@pytest.mark.asyncio
async def test_post_items_returns_a_slug(sessionmaker_for_test):
    async with items_client(sessionmaker_for_test) as client:
        response = await client.post("/api/items", json=_item("Arrival"))
    assert response.status_code == 201
    assert response.json()["slug"] == "arrival"


@pytest.mark.asyncio
async def test_bulk_gives_every_row_a_distinct_slug(sessionmaker_for_test):
    async with items_client(sessionmaker_for_test) as client:
        await client.post("/api/items", json=_item("Dune"))
        response = await client.post(
            "/api/items/bulk",
            json={
                "items": [
                    _item("Dune", external_source="tmdb", external_id="1"),
                    _item("Dune", external_source="tmdb", external_id="2"),
                    _item("Arrival", external_source="tmdb", external_id="3"),
                ]
            },
        )
    assert response.status_code == 201
    async with sessionmaker_for_test() as session:
        slugs = list(await session.scalars(select(Item.slug)))
    assert None not in slugs
    assert len(slugs) == 4 and len(set(slugs)) == 4
    assert "dune" in slugs and "arrival" in slugs


# The one app file allowed a Core insert of Item, as a POSIX path from backend/.
ALLOWED_BULK_INSERT = "shelf/commit.py"
NOT_APP_CODE = {".venv", "tests", "migrations", "scripts", "node_modules"}


def core_item_inserts(root: Path) -> list[str]:
    """POSIX paths (from `root`) of app files that insert an Item through Core."""
    found = []
    for here, dirs, files in os.walk(root):
        dirs[:] = sorted(
            d for d in dirs if d not in NOT_APP_CODE and d != "__pycache__"
        )
        for name in sorted(files):
            if not name.endswith(".py"):
                continue
            path = Path(here) / name
            source = path.read_text()
            if (
                re.search(r"(pg_)?insert\(\s*Item\b", source)
                or "Item.__table__.insert" in source
            ):
                found.append(path.relative_to(root).as_posix())
    return found


def check_item_insert_paths(root: Path) -> None:
    """Fails unless the allowed bulk path is the only Core insert of Item."""
    assert core_item_inserts(root) == [ALLOWED_BULK_INSERT]
    assert "_new_slug" in (root / ALLOWED_BULK_INSERT).read_text()


def test_no_module_inserts_items_outside_the_covered_paths():
    """A new way to create an Item that skips the ORM listener would leave its
    slug null. Every `Item(` construction outside tests is an ORM insert
    (covered by shelf/models.py's listener); the only Core insert is
    shelf/commit.py's bulk path, which names
    `_new_slug`. Anything else fails here, in any package."""
    check_item_insert_paths(BACKEND)


def test_the_insert_scan_fails_on_an_empty_package_and_on_a_stray_insert(tmp_path):
    empty = tmp_path / "empty"
    (empty / "pkg").mkdir(parents=True)
    (empty / "pkg" / "__init__.py").write_text('"""Empty."""\n')
    assert core_item_inserts(empty) == []
    with pytest.raises(AssertionError):
        check_item_insert_paths(empty)

    ok = tmp_path / "ok"
    ok.mkdir()
    (ok / ALLOWED_BULK_INSERT).parent.mkdir()
    (ok / ALLOWED_BULK_INSERT).write_text("stmt = insert(Item)\n_new_slug = 1\n")
    (ok / "tests").mkdir()
    (ok / "tests" / "t.py").write_text("stmt = insert(Item)\n")
    (ok / "migrations").mkdir()
    (ok / "migrations" / "m.py").write_text("stmt = insert(Item)\n")
    check_item_insert_paths(ok)

    (ok / "sub").mkdir()
    (ok / "sub" / ALLOWED_BULK_INSERT).parent.mkdir(parents=True)
    (ok / "sub" / ALLOWED_BULK_INSERT).write_text("stmt = pg_insert(Item)\n")
    assert core_item_inserts(ok) == [ALLOWED_BULK_INSERT, f"sub/{ALLOWED_BULK_INSERT}"]
    with pytest.raises(AssertionError):
        check_item_insert_paths(ok)


# --- lookup by slug and by id ------------------------------------------------


async def _public_item(factory, title, **extra) -> Item:
    async with factory() as session:
        item = Item(
            type=ItemType.GAME,
            title=title,
            status=ItemStatus.FINISHED,
            finished_at=date(2026, 1, 1),
            is_public=extra.pop("is_public", True),
            **extra,
        )
        session.add(item)
        await session.commit()
        await session.refresh(item)
        return item


@pytest.mark.asyncio
async def test_the_public_item_reads_by_slug_and_by_id(sessionmaker_for_test):
    item = await _public_item(sessionmaker_for_test, "Catherine: Full Body")
    async with public_client(sessionmaker_for_test) as client:
        by_slug = await client.get("/api/public/items/catherine-full-body")
        by_id = await client.get(f"/api/public/items/{item.id}")
        listing = await client.get("/api/public/items")
    assert by_slug.status_code == by_id.status_code == 200
    assert by_slug.json()["id"] == by_id.json()["id"] == str(item.id)
    assert by_slug.json()["slug"] == "catherine-full-body"
    assert [row["slug"] for row in listing.json()] == ["catherine-full-body"]


@pytest.mark.asyncio
async def test_an_unknown_or_private_key_is_a_404(sessionmaker_for_test):
    private = await _public_item(sessionmaker_for_test, "Secret", is_public=False)
    async with public_client(sessionmaker_for_test) as client:
        assert (await client.get("/api/public/items/nothing-here")).status_code == 404
        assert (await client.get("/api/public/items/secret")).status_code == 404
        assert (await client.get(f"/api/public/items/{private.id}")).status_code == 404
        assert (await client.get("/api/public/items/Not_A_Slug")).status_code == 404


@pytest.mark.asyncio
async def test_the_comic_reads_under_an_item_accept_a_slug(sessionmaker_for_test):
    async with sessionmaker_for_test() as session:
        comic = Item(
            type=ItemType.COMIC, title="Saga", status=ItemStatus.BACKLOG, is_public=True
        )
        session.add(comic)
        await session.commit()
    async with public_client(sessionmaker_for_test) as client:
        wall = await client.get("/api/public/items/saga/issues")
        missing = await client.get("/api/public/items/nope/issues")
    assert wall.status_code == 200
    assert missing.status_code == 404


# --- the public stats filter -------------------------------------------------


@pytest.mark.asyncio
async def test_the_public_stats_filter_names_a_page_only_for_a_public_item(
    sessionmaker_for_test,
):
    public = await _public_item(sessionmaker_for_test, "Open Game")
    private = await _public_item(sessionmaker_for_test, "Hidden Game", is_public=False)
    async with sessionmaker_for_test() as session:
        comic = Item(
            type=ItemType.COMIC,
            title="Open Comic",
            status=ItemStatus.BACKLOG,
            is_public=True,
        )
        session.add(comic)
        await seed_volumes(session, comic, [{"from": 1, "to": 12}])
        await session.commit()
        keep = await public_path_filter(session, date(2026, 10, 20))
    assert keep("/shelf/open-game")
    assert keep(f"/shelf/{public.id}")
    assert keep("/shelf/open-comic/12")
    assert keep(f"/shelf/{comic.id}/12")
    assert not keep("/shelf/open-game/12")
    assert not keep("/shelf/hidden-game")
    assert not keep(f"/shelf/{private.id}")
    assert not keep("/shelf/unknown-slug")
    # Pages that are not items pass the allowlist on their own rules.
    assert keep("/shelf/year/2026")
    assert keep("/shelf/games")


@pytest.mark.asyncio
async def test_an_unknown_key_never_scans_the_public_items(sessionmaker_for_test):
    # Every 404 probe used to read the whole public table, JSONB and all.
    from sqlalchemy import event

    await _public_item(sessionmaker_for_test, "Real Item")
    private = await _public_item(sessionmaker_for_test, "Secret", is_public=False)
    statements: list[str] = []
    sync_engine = sessionmaker_for_test.kw["bind"].sync_engine

    def record(conn, cursor, statement, *_):
        statements.append(statement)

    event.listen(sync_engine, "before_cursor_execute", record)
    try:
        async with public_client(sessionmaker_for_test) as client:
            for key in ("nonexistent-slug", str(uuid.uuid4()), str(private.id)):
                assert (await client.get(f"/api/public/items/{key}")).status_code == 404
    finally:
        event.remove(sync_engine, "before_cursor_execute", record)

    scans = [
        s
        for s in statements
        if "FROM items" in s and "items.id =" not in s and "items.slug =" not in s
    ]
    assert scans == []


@pytest.mark.asyncio
async def test_a_rolled_back_flush_does_not_keep_its_slug_taken(
    sessionmaker_for_test,
):
    from sqlalchemy.exc import IntegrityError

    async with sessionmaker_for_test() as session:
        existing = Item(type=ItemType.MOVIE, title="Other", status=ItemStatus.BACKLOG)
        session.add(existing)
        await session.commit()
        with pytest.raises(IntegrityError):
            async with session.begin_nested():
                # Same primary key: the slug is handed out, then the insert fails.
                session.add(
                    Item(
                        id=existing.id,
                        type=ItemType.MOVIE,
                        title="Dune",
                        status=ItemStatus.BACKLOG,
                    )
                )
                await session.flush()
        assert "pending_item_slugs" not in session.info
        retry = Item(type=ItemType.MOVIE, title="Dune", status=ItemStatus.BACKLOG)
        session.add(retry)
        await session.flush()
        assert retry.slug == "dune"


@pytest.mark.asyncio
async def test_bulk_slug_checks_are_one_query_with_the_same_slugs(
    engine, sessionmaker_for_test
):
    """#983: a slug used to cost one LIKE query per row. Same outcome: the
    bare slug for the first free title, a short-id suffix for a repeat."""
    from sqlalchemy import event

    seen: list[str] = []

    def record(conn, cursor, statement, *rest):
        if "items.slug LIKE" in statement:
            seen.append(statement)

    async with items_client(sessionmaker_for_test) as client:
        await client.post("/api/items", json=_item("Dune"))
        event.listen(engine.sync_engine, "before_cursor_execute", record)
        try:
            response = await client.post(
                "/api/items/bulk",
                json={
                    "items": [
                        _item("Dune", external_source="tmdb", external_id="1"),
                        _item("Dune", external_source="tmdb", external_id="2"),
                        _item("Arrival", external_source="tmdb", external_id="3"),
                        _item("Arrival 2", external_source="tmdb", external_id="4"),
                    ]
                },
            )
        finally:
            event.remove(engine.sync_engine, "before_cursor_execute", record)
    assert response.status_code == 201
    assert len(seen) == 1
    async with sessionmaker_for_test() as session:
        slugs = {
            (title, slug)
            for title, slug in await session.execute(select(Item.title, Item.slug))
        }
    by_title: dict[str, list[str]] = {}
    for title, slug in slugs:
        by_title.setdefault(title, []).append(slug)
    assert "dune" in by_title["Dune"]
    assert len(by_title["Dune"]) == 3 and len(set(by_title["Dune"])) == 3
    assert [s.startswith("dune-") for s in by_title["Dune"]].count(True) == 2
    assert by_title["Arrival"] == ["arrival"] and by_title["Arrival 2"] == ["arrival-2"]


def test_a_game_called_watched_does_not_take_the_diary_route():
    item = uuid.uuid4()
    slug = item_slugs.unique_slug("Watched", "game", item, lambda c: False)
    assert slug == f"watched-{item.hex[:6]}"


def test_a_game_called_queue_does_not_take_the_queue_route():
    item = uuid.uuid4()
    slug = item_slugs.unique_slug("Queue", "game", item, lambda c: False)
    assert slug == f"queue-{item.hex[:6]}"


CORE_ITEM_DELETE = re.compile(
    r"\bdelete\(\s*(?:[\w.]*\.)?Item\b"
    r"|Item\.__table__\.delete"
    r"|(?i:DELETE\s+FROM\s+items\b)"
)


def core_item_deletes(root: Path) -> list[str]:
    """POSIX paths (from `root`) of app files that delete Items through Core.

    `models.py`'s `before_delete` hook (#1153) makes a private film's title
    private before the row goes; a Core delete would skip it."""
    found = []
    for here, dirs, files in os.walk(root):
        dirs[:] = sorted(
            d for d in dirs if d not in NOT_APP_CODE and d != "__pycache__"
        )
        for name in sorted(files):
            if not name.endswith(".py"):
                continue
            path = Path(here) / name
            text = path.read_text()
            if CORE_ITEM_DELETE.search(text):
                found.append(path.relative_to(root).as_posix())
    return found


def test_no_module_deletes_items_through_core():
    """#1153: an ORM delete of an Item runs the `before_delete` hook that
    keeps a linked watch title private; a Core delete would not."""
    assert core_item_deletes(BACKEND) == []


def test_the_delete_scan_finds_a_stray_core_delete(tmp_path):
    (tmp_path / "pkg").mkdir()
    (tmp_path / "pkg" / "a.py").write_text("await s.execute(delete(Item))\n")
    (tmp_path / "pkg" / "b.py").write_text("Item.__table__.delete()\n")
    (tmp_path / "pkg" / "c.py").write_text("await s.delete(item)\n")
    (tmp_path / "pkg" / "d.py").write_text("delete(models.Item)\n")
    (tmp_path / "pkg" / "e.py").write_text("delete(shelf.models.Item)\n")
    (tmp_path / "pkg" / "f.py").write_text('text("delete  from Items where x")\n')
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests" / "t.py").write_text("delete(Item)\n")
    assert core_item_deletes(tmp_path) == [
        "pkg/a.py",
        "pkg/b.py",
        "pkg/d.py",
        "pkg/e.py",
        "pkg/f.py",
    ]


def test_the_item_before_delete_hook_is_attached():
    from sqlalchemy import event

    from models import _keep_a_private_items_title_private

    assert event.contains(Item, "before_delete", _keep_a_private_items_title_private)
