"""The physical catalogue's admin routes: refresh, resolve and status.

Everything is admin-only, synchronous and pressed by hand (spec §6). Each
source's refresh is its own catalogue_runs row and its own commit, so a store
that fails late in a refresh never loses the ones read before it. One lock
covers every writing route: Render runs one instance, and two refreshes
interleaving their upserts would make the run counts meaningless.

A run is committed when it starts, so a refresh cut short by a restart
leaves an open run the status page reads as interrupted, and any exception
inside one source is recorded as that source's failed run -- the refresh
moves on to the next source instead of answering 500.

A store archives the listings it no longer saw, and a registry retires its
editions, only after a clean run: something seen, not short against the last
successful run, and no handle or schema error -- a store whose one broken
collection hid half its stock has not proved that stock gone.

The Switch 1 registry is its own press (refresh-switch1): the sheet, then
IGDB's Switch list for bulk matching, both read before anything is written.
A store refresh hands back to Resolve any Switch 1 title the matcher hid
that a store now sells.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from collections.abc import Callable
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from core.auth import require_admin
from core.deps import make_get_session, require_lock
from db import scalar_count
from models import (
    CatalogueGame,
    CatalogueMatch,
    CatalogueRun,
    Item,
    ItemType,
    ListingAvailability,
    MatchDecision,
    PhysicalEdition,
    PhysicalFormat,
    ReleasePrecision,
    StoreListing,
)
from physical_sources import registry as sheet
from physical_sources import registry_switch1 as switch1_sheet
from physical_sources import shopify, tracker, wire, woocommerce
from physical_sources.base import HostThrottle, PhysicalSourceError
from physical_sources.catalogue import (
    archive_retired_stores,
    count_live,
    failure_streaks,
    finish_run,
    is_short,
    latest_runs,
    previous_rows_seen,
    recently_checked_handles,
    run_failed,
    start_run,
    upsert_editions,
    upsert_listings,
)
from physical_sources.collapse import item_note
from physical_sources.courtesy import robots_for
from physical_sources.limits import (
    MAX_PRICE,
    NEEDS_ATTENTION_AFTER,
    REGISTRY_WORDS,
    RESOLVE_LIMIT,
    SWITCH_2,
)
from physical_sources.platform_policy import INGESTED_PLATFORMS, ingest_platform
from physical_sources.resolve import (
    ResolveResult,
    UnknownGame,
    count_pending,
    ignore,
    link_by_hand,
    rekey_platform,
    resolve_batch,
)
from physical_sources.stores import STORES
from physical_sources.switch1_ingest import (
    count_unmatched,
    ingest_switch1,
    release_listed_ignores,
)
from physical_sources.sync import (
    disagreements,
    item_view,
    registry_editions,
    sync_items,
)
from sources.base import SourceError, SourceNotConfigured
from sources.igdb import PLATFORM_NAMES

logger = logging.getLogger(__name__)

# The registry-kind rows of the status listing. Not collapse.REGISTRY_SOURCES,
# which decides the registry dates /api/public/next may show, and leaves the
# Switch 1 sheet out on purpose.
STATUS_REGISTRY_SOURCES = ("nscollectors", "switch2tracker", "nscollectors_ns1")
SOURCE_NAMES = {
    **{key: config.name for key, config in STORES.items()},
    "nscollectors": "r/NSCollectors registry",
    "switch2tracker": "switch2-tracker",
    "nscollectors_ns1": "Switch 1 registry",
    "igdb_platform": "N64 (IGDB)",
    "resolve": "Resolve",
}


class RunOut(BaseModel):
    source: str
    name: str
    started_at: datetime
    finished_at: datetime | None
    ok: bool | None
    rows_seen: int
    rows_changed: int
    rows_retired: int
    items_synced: int
    unresolved_remaining: int
    short_run: bool
    # Open past STALE_RUN_MINUTES: the process restarted mid-run.
    interrupted: bool
    errors: list[dict]


class RefreshIn(BaseModel):
    stores: list[str] | None = None
    # Every store on one adapter; `stores` wins when both are given. The
    # nightly refreshes WooCommerce here and walks Shopify on its runner.
    adapter: Literal["shopify", "woocommerce"] | None = None


class RefreshOut(BaseModel):
    runs: list[RunOut]
    unresolved_remaining: int


class ResolveOut(BaseModel):
    resolved: int
    pending: int
    games_fetched: int
    unresolved_remaining: int
    errors: list[dict]


class SourceStatus(BaseModel):
    source: str
    name: str
    kind: str
    last_run: RunOut | None
    consecutive_failures: int
    needs_attention: bool


class StatusOut(BaseModel):
    sources: list[SourceStatus]
    totals: dict[str, int]


class NeedsMatchKey(BaseModel):
    title_normalized: str
    platform_id: int
    platform: str | None
    title: str
    sources: list[str]
    rows: int
    candidates: list[dict]


class NeedsMatchOut(BaseModel):
    keys: list[NeedsMatchKey]
    total: int


class MatchIn(BaseModel):
    """Exactly one of: link to a game, ignore, or give the key a platform."""

    title_normalized: str
    platform_id: int
    igdb_id: int | None = None
    ignored: bool = False
    new_platform_id: int | None = None

    @model_validator(mode="after")
    def one_action(self) -> MatchIn:
        chosen = [
            self.igdb_id is not None,
            self.ignored,
            self.new_platform_id is not None,
        ]
        if sum(chosen) != 1:
            raise ValueError("Send one of igdb_id, ignored or new_platform_id.")
        return self


class MatchOut(BaseModel):
    action: str
    moved: int = 0


class EditionOut(BaseModel):
    id: uuid.UUID
    region: str
    physical_format: str | None
    format_words: str | None
    cart_id: str | None


class RegistryNoteOut(BaseModel):
    edition: EditionOut | None
    agrees: bool | None
    note: str | None


class DisagreementOut(BaseModel):
    item_id: uuid.UUID
    title: str
    region: str
    yours: str | None
    yours_source: str | None
    registry: str
    cart_id: str | None
    note: str


class DisagreementsOut(BaseModel):
    items: list[DisagreementOut]


# One store's walk, posted by the nightly runner (scripts/walk_stores.py).
# The caps are far above any store (iam8bit, the largest, lists about 600
# rows on page 1) and only bound a body's size.
MAX_INGEST_ROWS = 20_000
MAX_INGEST_ERRORS = 200


class IngestIn(BaseModel):
    products: list[dict] = Field(max_length=MAX_INGEST_ROWS)
    errors: list[dict] = Field(max_length=MAX_INGEST_ERRORS)


class HtmlSkipOut(BaseModel):
    handles: list[str]


# store_listings' column lengths; Text columns get a generous cap, raw a
# serialised one (a body excerpt plus tags and options).
_TEXT_LIMITS = {
    "store": 40,
    "store_product_id": 40,
    "variant_id": 40,
    "region": 4,
    "title": 500,
    "title_normalized": 500,
    "edition_label": 100,
    "platform_label": 60,
    "currency": 3,
    "handle": 2000,
    "url": 2000,
    "release_text": 2000,
    "format_evidence": 2000,
    "image_url": 2000,
    "availability": 20,
    "release_precision": 20,
    "format_hint": 20,
    "format_tier": 20,
}
MAX_RAW_CHARS = 50_000
# What a walk writes: never archived (the run decides that) and only the
# store tiers, never an owner's (manual, cart_id, photo) or the registry's.
_WALK_VALUES = {
    "availability": {
        a.value for a in ListingAvailability if a is not ListingAvailability.ARCHIVED
    },
    "release_precision": {p.value for p in ReleasePrecision},
    "format_hint": {f.value for f in PhysicalFormat},
    "format_tier": {"store_text", "store_policy", "platform_policy"},
}


def ingest_rows(key: str, body: IngestIn) -> tuple[list, list]:
    """The posted walk as rows and errors, or a 422 naming the first problem.

    Only a store's own rows: its key, its host. Database constraints are
    still the last word; this answers the runner with a reason instead of a
    failed run.
    """
    config = STORES[key]
    prefix = f"https://{config.domain}/"
    products, errors = [], []
    for index, data in enumerate(body.products):
        try:
            product = wire.product_from_wire(data)
        except ValueError as error:
            raise HTTPException(422, f"products[{index}]: {error}") from None
        problem = _row_problem(product, key, prefix)
        if problem:
            raise HTTPException(422, f"products[{index}]: {problem}")
        products.append(product)
    for index, data in enumerate(body.errors):
        try:
            error = wire.error_from_wire(data)
        except ValueError as problem:
            raise HTTPException(422, f"errors[{index}]: {problem}") from None
        if len(error.code) > 60 or len(error.detail) > 2000:
            raise HTTPException(422, f"errors[{index}]: too long")
        errors.append(error)
    return products, errors


def _row_problem(product, key: str, prefix: str) -> str | None:
    if product.store != key:
        return f"store is {product.store!r}, not {key!r}"
    if not product.url.startswith(prefix):
        return "url is not on the store's host"
    for name, limit in _TEXT_LIMITS.items():
        value = getattr(product, name)
        if value is not None and len(value) > limit:
            return f"{name} is longer than {limit}"
    for name, allowed in _WALK_VALUES.items():
        value = getattr(product, name)
        if value is not None and value not in allowed:
            return f"{name} {value!r} is not one a walk writes"
    if product.platform_id is not None and not 0 < product.platform_id < 2**15:
        return "platform_id is out of range"
    if product.price is not None and not 0 <= product.price <= MAX_PRICE:
        return "price is out of range"
    if any(len(handle) > 200 for handle in product.collections_seen):
        return "a collection handle is too long"
    if len(json.dumps(product.raw)) > MAX_RAW_CHARS:
        return f"raw is longer than {MAX_RAW_CHARS} characters"
    return None


def run_out(run: CatalogueRun) -> RunOut:
    return RunOut(
        source=run.source,
        name=SOURCE_NAMES.get(run.source, run.source),
        started_at=run.started_at,
        finished_at=run.finished_at,
        ok=run.ok,
        rows_seen=run.rows_seen or 0,
        rows_changed=run.rows_changed or 0,
        rows_retired=run.rows_retired or 0,
        items_synced=run.items_synced or 0,
        unresolved_remaining=run.unresolved_remaining or 0,
        short_run=bool(run.short_run),
        interrupted=run.ok is None and run_failed(run),
        errors=list(run.errors or []),
    )


def _warning_entry(warning: str) -> dict:
    code, _, detail = warning.rpartition(":")
    if "unknown_card_type" in code:
        return {"code": "unknown_card_type", "detail": detail}
    return {"code": "info", "detail": warning}


def _waiting_on_a_human():
    """Pending decisions some live row still carries: unretired editions,
    unarchived listings. One a later refresh re-keyed or retired has nothing
    left to link, so neither the list nor its count shows it."""

    def carried_by(model, is_live):
        return (
            select(model.title_normalized)
            .where(
                model.title_normalized == CatalogueMatch.title_normalized,
                model.platform_id == CatalogueMatch.platform_id,
                is_live,
            )
            .exists()
        )

    return (
        CatalogueMatch.decided_by == MatchDecision.PENDING,
        or_(
            carried_by(PhysicalEdition, PhysicalEdition.retired_at.is_(None)),
            carried_by(StoreListing, StoreListing.availability != "archived"),
        ),
    )


def create_physical_router(
    factory: async_sessionmaker[AsyncSession],
    registry: dict,
    http_client_factory: Callable,
    sheets_key: str | None,
    lock: asyncio.Lock | None = None,
) -> APIRouter:
    """Builds the catalogue routes. `http_client_factory` returns an async
    context-managed HTTP client carrying the tracker's User-Agent; tests pass
    one that serves the recorded fixtures. `lock` is the catalogue's write
    lock, shared with Radar's generate so the two never overlap."""
    router = APIRouter(
        prefix="/api/physical",
        tags=["physical"],
        dependencies=[Depends(require_admin)],
    )
    lock = lock or asyncio.Lock()

    get_session = make_get_session(factory)

    def igdb():
        return registry[ItemType.GAME]

    async def exclusive():
        require_lock(lock, detail="A refresh is already running")
        async with lock:
            yield

    async def guarded(source: str, work):
        """One source's run: committed at the start, finished by `work`, and
        recorded as a failure if `work` raises anything at all.

        `work` takes the run's id and opens its own short sessions per phase
        (no session is open while a store, sheet or IGDB answers). Returns
        (RunOut, run id, work's result or None after a failure). The RunOut
        is a snapshot read in a fresh session once the run is finished.
        """
        async with factory() as session:
            run = await start_run(session, source)
            run_id = run.id
            await session.commit()
        try:
            result = await work(run_id)
        except Exception as error:
            logger.exception("%s run failed", source)
            async with factory() as session:
                run = await session.get_one(CatalogueRun, run_id)
                await finish_run(
                    session,
                    run,
                    ok=False,
                    errors=[{"code": "internal", "detail": type(error).__name__}],
                )
                await session.commit()
                return run_out(run), run_id, None
        async with factory() as session:
            snapshot = run_out(await session.get_one(CatalogueRun, run_id))
        return snapshot, run_id, result

    async def finish(run_id, **fields) -> None:
        """A run finished in its own short write session."""
        async with factory() as session:
            run = await session.get_one(CatalogueRun, run_id)
            await finish_run(session, run, **fields)
            await session.commit()

    async def record_store(run_id, key: str, products, errors) -> None:
        """One store walk's rows and errors written as its run, wherever the
        walk ran: archiving only after a clean run (module docstring)."""
        async with factory() as session:
            previous = await previous_rows_seen(session, key)
            seen = len(products)
            short = is_short(seen, previous)
            ok = seen > 0
            changed, archived = await upsert_listings(
                session, products, key, archive=ok and not short and not errors
            )
            run = await session.get_one(CatalogueRun, run_id)
            await finish_run(
                session,
                run,
                ok=ok,
                rows_seen=seen,
                rows_changed=changed,
                rows_retired=archived,
                short_run=short,
                errors=[error.as_entry() for error in errors],
            )
            await session.commit()

    async def release_listed(session) -> None:
        # A Switch 1 title the registry's matcher hid and a store now sells
        # goes back to Resolve (switch1_ingest). The store runs are already
        # committed, so a failure here is logged, never a 500; the next
        # Switch 1 or store refresh releases them.
        try:
            await release_listed_ignores(session)
            await session.commit()
        except Exception:
            logger.warning("releasing listed Switch 1 ignores failed", exc_info=True)
            await session.rollback()

    async def refresh_store(client, throttle, key: str):
        config = STORES[key]

        async def work(run_id):
            robots = await robots_for(config.domain, client, throttle)
            if config.adapter == "shopify":
                # The read gets its own session, closed before the walk.
                async with factory() as session:
                    skip = await recently_checked_handles(session, key)
                products, errors = await shopify.list_products(
                    config, client, robots, throttle, html_skip=skip
                )
            else:
                products, errors = await woocommerce.list_products(
                    config, client, robots, throttle
                )
            await record_store(run_id, key, products, errors)

        snapshot, _, _ = await guarded(key, work)
        return snapshot

    async def refresh_editions(source: str, load) -> tuple:
        async def work(run_id):
            async with factory() as session:
                previous = await previous_rows_seen(session, source)
            try:
                rows, warnings = await load()
            except PhysicalSourceError as error:
                await finish(run_id, ok=False, errors=[error.as_entry()])
                return False
            short = is_short(len(rows), previous)
            ok = len(rows) > 0
            async with factory() as session:
                changed, retired = await upsert_editions(
                    session, rows, source, retire=ok and not short
                )
                run = await session.get_one(CatalogueRun, run_id)
                await finish_run(
                    session,
                    run,
                    ok=ok,
                    rows_seen=len(rows),
                    rows_changed=changed,
                    rows_retired=retired,
                    short_run=short,
                    errors=[_warning_entry(w) for w in warnings]
                    or ([] if ok else [{"code": "empty", "detail": "no rows"}]),
                )
                await session.commit()
            return ok

        snapshot, run_id, ok = await guarded(source, work)
        return snapshot, run_id, bool(ok)

    async def resolve_run(limit: int = RESOLVE_LIMIT) -> ResolveResult:
        async def work(run_id):
            outcome = await resolve_batch(factory, igdb(), limit)
            await finish(
                run_id,
                ok=not outcome.errors,
                rows_seen=outcome.resolved + outcome.pending,
                rows_changed=outcome.resolved,
                unresolved_remaining=outcome.unresolved_remaining,
                errors=outcome.errors,
            )
            return outcome

        snapshot, _, outcome = await guarded("resolve", work)
        if outcome is None:
            async with factory() as session:
                remaining = await count_pending(session)
            outcome = ResolveResult(
                unresolved_remaining=remaining,
                errors=list(snapshot.errors),
            )
        return outcome

    @router.post("/refresh", response_model=RefreshOut)
    async def refresh(
        body: RefreshIn | None = None,
        _lock=Depends(exclusive),
    ) -> RefreshOut:
        """Walks the named stores (default all, or all on `adapter`), then one
        resolve batch."""
        keys = (body.stores if body and body.stores else None) or [
            key
            for key, config in STORES.items()
            if body is None or body.adapter in (None, config.adapter)
        ]
        unknown = [key for key in keys if key not in STORES]
        if unknown:
            raise HTTPException(
                status_code=422, detail=f"Unknown store: {', '.join(unknown)}"
            )
        throttle = HostThrottle()
        runs = []
        async with http_client_factory() as client:
            for key in keys:
                runs.append(await refresh_store(client, throttle, key))
        async with factory() as session:
            await archive_retired_stores(session, tuple(STORES))
            await release_listed(session)
        outcome = await resolve_run()
        return RefreshOut(
            runs=runs,
            unresolved_remaining=outcome.unresolved_remaining,
        )

    def shopify_store(key: str) -> str:
        if key not in STORES or STORES[key].adapter != "shopify":
            raise HTTPException(422, f"Not a Shopify store: {key}")
        return key

    @router.get("/stores/{key}/html-skip", response_model=HtmlSkipOut)
    async def html_skip(
        key: str, session: AsyncSession = Depends(get_session)
    ) -> HtmlSkipOut:
        """The handles whose product page a walk read within
        HTML_RECHECK_DAYS, for a walk run off Render to skip."""
        handles = await recently_checked_handles(session, shopify_store(key))
        return HtmlSkipOut(handles=sorted(handles))

    @router.post("/stores/{key}/ingest", response_model=RunOut)
    async def ingest(
        key: str,
        body: IngestIn,
        _lock=Depends(exclusive),
        # Unused, kept: dependencies resolve before the body is validated, so
        # a database failure still answers 500 ahead of a 422 (test_job_token).
        _session: AsyncSession = Depends(get_session),
    ) -> RunOut:
        """One Shopify store's walk, read on the nightly runner, recorded as
        that store's run exactly as a walk here would be (record_store).

        A refused body is still recorded, as a failed run naming the reason,
        so /admin/catalogue shows the store failing rather than a stale run.
        """
        try:
            products, errors = ingest_rows(shopify_store(key), body)
        except HTTPException as refused:
            if key not in STORES or STORES[key].adapter != "shopify":
                raise
            async with factory() as session:
                run = await start_run(session, key)
                await finish_run(
                    session,
                    run,
                    ok=False,
                    errors=[{"code": "ingest_refused", "detail": refused.detail[:500]}],
                )
                await session.commit()
            raise

        async def work(run_id):
            await record_store(run_id, key, products, errors)

        snapshot, _, _ = await guarded(key, work)
        async with factory() as session:
            await release_listed(session)
        return snapshot

    @router.post("/refresh-registry", response_model=RefreshOut)
    async def refresh_registry(
        _lock=Depends(exclusive),
    ) -> RefreshOut:
        """The sheet, then the tracker; one resolve batch; then the sync."""
        throttle = HostThrottle()
        async with http_client_factory() as client:

            async def load_sheet():
                return await sheet.list_editions(client, sheets_key, throttle)

            async def load_tracker():
                robots = await robots_for(tracker.HOST, client, throttle)
                if not robots.can_fetch(tracker.URL):
                    raise PhysicalSourceError(
                        "robots.txt disallows the tracker", code="robots_disallowed"
                    )
                return tracker.parse_games(
                    await tracker.fetch_games(client, throttle)
                ), []

            sheet_out, sheet_id, sheet_ok = await refresh_editions(
                "nscollectors", load_sheet
            )
            tracker_out, _, _ = await refresh_editions("switch2tracker", load_tracker)
        outcome = await resolve_run()
        if sheet_ok:
            # One session for the sync; re-read by id after a rollback.
            async with factory() as session:
                try:
                    synced = await sync_items(session)
                    sheet_run = await session.get(CatalogueRun, sheet_id)
                    if sheet_run is None:
                        raise RuntimeError("the sheet's catalogue run is gone")
                    sheet_run.items_synced = synced
                    await session.commit()
                except Exception as error:
                    logger.exception("registry sync failed")
                    await session.rollback()
                    sheet_run = await session.get(CatalogueRun, sheet_id)
                    if sheet_run is None:
                        raise
                    sheet_run.errors = [
                        *(sheet_run.errors or []),
                        {"code": "sync_failed", "detail": type(error).__name__},
                    ]
                    await session.commit()
                sheet_out = run_out(sheet_run)
        return RefreshOut(
            runs=[sheet_out, tracker_out],
            unresolved_remaining=outcome.unresolved_remaining,
        )

    @router.post("/refresh-platform", response_model=RunOut)
    async def refresh_platform(
        platform_id: int = Query(...),
        _lock=Depends(exclusive),
    ) -> RunOut:
        """The N64 ingest; Switch 1 and everything else are 422."""
        if platform_id not in INGESTED_PLATFORMS:
            raise HTTPException(
                status_code=422,
                detail="Only the Nintendo 64 (platform 4) is ingested from IGDB",
            )
        async with factory() as session:
            previous = await previous_rows_seen(session, "igdb_platform")

        async def work(run_id):
            # ingest_platform keeps its body: one session for the whole job.
            async with factory() as session:
                outcome = await ingest_platform(
                    session, igdb(), platform_id, previous=previous
                )
                errors = list(outcome.errors)
                if previous is None and outcome.rows:
                    errors.append(
                        {
                            "code": "info",
                            "detail": f"{outcome.with_cover} of {outcome.rows} "
                            "with a cover",
                        }
                    )
                run = await session.get_one(CatalogueRun, run_id)
                await finish_run(
                    session,
                    run,
                    ok=outcome.rows > 0 and not outcome.errors,
                    rows_seen=outcome.rows,
                    rows_changed=outcome.changed,
                    rows_retired=outcome.retired,
                    short_run=outcome.short,
                    errors=errors,
                )
                await session.commit()

        snapshot, _, _ = await guarded("igdb_platform", work)
        return snapshot

    @router.post("/refresh-switch1", response_model=RunOut)
    async def refresh_switch1(
        _lock=Depends(exclusive),
    ) -> RunOut:
        """The Switch 1 registry: the sheet, bulk-matched to IGDB's Switch
        list by name, then snapshots for what matched. IGDB is still never a
        physical source for Switch 1: refresh-platform refuses 130."""
        async with factory() as session:
            previous = await previous_rows_seen(session, switch1_sheet.SOURCE)
        throttle = HostThrottle()
        async with http_client_factory() as client:

            async def work(run_id):
                try:
                    rows, warnings = await switch1_sheet.list_editions(
                        client, sheets_key, throttle
                    )
                except PhysicalSourceError as error:
                    await finish(run_id, ok=False, errors=[error.as_entry()])
                    return
                outcome = await ingest_switch1(factory, igdb(), rows, previous=previous)
                errors = [_warning_entry(w) for w in warnings] + outcome.errors
                if not outcome.fatal:
                    errors.append(
                        {
                            "code": "info",
                            "detail": f"{outcome.matched} newly matched, "
                            f"{outcome.unmatched} unmatched, "
                            f"{outcome.left_to_resolve} left to Resolve",
                        }
                        if outcome.rows
                        else {"code": "empty", "detail": "no rows"}
                    )
                async with factory() as session:
                    run = await session.get_one(CatalogueRun, run_id)
                    await finish_run(
                        session,
                        run,
                        ok=outcome.rows > 0 and not outcome.fatal,
                        rows_seen=outcome.rows,
                        rows_changed=outcome.changed,
                        rows_retired=outcome.retired,
                        unresolved_remaining=await count_pending(session),
                        short_run=outcome.short,
                        errors=errors,
                    )
                    await session.commit()

            snapshot, _, _ = await guarded(switch1_sheet.SOURCE, work)
        return snapshot

    @router.post("/resolve", response_model=ResolveOut)
    async def resolve(
        # Capped: each key is one or two IGDB queries inside this request.
        limit: int = Query(RESOLVE_LIMIT, ge=1, le=200),
        _lock=Depends(exclusive),
    ) -> ResolveOut:
        """One resolve batch; the page loops this until nothing remains."""
        outcome = await resolve_run(limit)
        return ResolveOut(
            resolved=outcome.resolved,
            pending=outcome.pending,
            games_fetched=outcome.games_fetched,
            unresolved_remaining=outcome.unresolved_remaining,
            errors=outcome.errors,
        )

    @router.get("/needs-match", response_model=NeedsMatchOut)
    async def needs_match(
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
        session: AsyncSession = Depends(get_session),
    ) -> NeedsMatchOut:
        """Keys a human has to decide: searched without a sure match, or
        with no platform the store would say."""
        pending = {
            (m.title_normalized, m.platform_id): list(m.candidates or [])
            for m in await session.scalars(
                select(CatalogueMatch).where(*_waiting_on_a_human())
            )
        }
        decided_platformless = set(
            await session.scalars(
                select(CatalogueMatch.title_normalized).where(
                    CatalogueMatch.platform_id == 0
                )
            )
        )
        platformless = [
            row
            for row in await session.scalars(
                select(StoreListing).where(
                    StoreListing.platform_id.is_(None),
                    StoreListing.platform.is_(None),
                    StoreListing.is_game.is_(True),
                    StoreListing.availability != "archived",
                )
            )
            if row.title_normalized not in decided_platformless
        ]
        rows: dict[tuple[str, int], list] = {key: [] for key in pending}
        for row in platformless:
            rows.setdefault((row.title_normalized, 0), []).append(row)
        if pending:
            titles = {title for title, _ in pending}
            live = {
                PhysicalEdition: PhysicalEdition.retired_at.is_(None),
                StoreListing: StoreListing.availability != "archived",
            }
            for model, is_live in live.items():
                for row in await session.scalars(
                    select(model).where(model.title_normalized.in_(titles), is_live)
                ):
                    key = (row.title_normalized, row.platform_id)
                    if key in pending:
                        rows[key].append(row)
        keys = []
        for (title_normalized, platform_id), found in sorted(rows.items()):
            editions = [r for r in found if isinstance(r, PhysicalEdition)]
            keys.append(
                NeedsMatchKey(
                    title_normalized=title_normalized,
                    platform_id=platform_id,
                    platform=PLATFORM_NAMES.get(platform_id),
                    title=(editions or found)[0].title,
                    sources=sorted(
                        {getattr(r, "store", None) or r.source for r in found}
                    ),
                    rows=len(found),
                    candidates=pending.get((title_normalized, platform_id), []),
                )
            )
        return NeedsMatchOut(keys=keys[offset : offset + limit], total=len(keys))

    @router.post("/matches", response_model=MatchOut)
    async def decide_match(
        body: MatchIn,
        _lock=Depends(exclusive),
        session: AsyncSession = Depends(get_session),
    ) -> MatchOut:
        """Link a key by hand, ignore it, or give a platform-less key one."""
        if body.new_platform_id is not None:
            if body.new_platform_id not in PLATFORM_NAMES:
                raise HTTPException(status_code=422, detail="Unknown platform id")
            if body.platform_id != 0:
                # A store that states a platform restates it on every
                # refresh, so a correction could not stick; only a key with
                # no platform can be given one.
                raise HTTPException(
                    status_code=422,
                    detail="Only a key with no platform can be given one",
                )
            moved = await rekey_platform(
                session, body.title_normalized, body.platform_id, body.new_platform_id
            )
            await session.commit()
            return MatchOut(action="rekeyed", moved=moved)
        if body.ignored:
            await ignore(session, body.title_normalized, body.platform_id)
            await session.commit()
            return MatchOut(action="ignored")
        if body.igdb_id is None:
            # Unreachable: MatchIn.one_action guarantees exactly one action, so
            # this is the igdb_id one; the test only narrows the type.
            raise HTTPException(
                status_code=422,
                detail="Send one of igdb_id, ignored or new_platform_id.",
            )
        try:
            await link_by_hand(
                session, igdb(), body.title_normalized, body.platform_id, body.igdb_id
            )
        except UnknownGame as error:
            raise HTTPException(
                status_code=404, detail=f"IGDB has no game {error.args[0]}"
            ) from error
        except SourceNotConfigured as error:
            raise HTTPException(status_code=503, detail=str(error)) from error
        except SourceError as error:
            raise HTTPException(status_code=502, detail=str(error)) from error
        await session.commit()
        return MatchOut(action="linked")

    @router.get("/items/{item_id}/registry", response_model=RegistryNoteOut)
    async def item_registry(
        item_id: uuid.UUID, session: AsyncSession = Depends(get_session)
    ) -> RegistryNoteOut:
        """What the registry says about one copy; Switch 2 copies only."""
        item = await session.get(Item, item_id)
        if item is None:
            raise HTTPException(status_code=404, detail="Item not found")
        if item.platform_id != SWITCH_2:
            return RegistryNoteOut(edition=None, agrees=None, note=None)
        external_id = item.external_id
        igdb_id = (
            int(external_id)
            if external_id is not None and external_id.isdigit()
            else None
        )
        editions = (
            (await registry_editions(session, {igdb_id})).get(igdb_id, [])
            if item.external_source == "igdb" and igdb_id is not None
            else []
        )
        note = item_note(item_view(item), editions)
        edition = note.edition
        return RegistryNoteOut(
            edition=EditionOut(
                id=uuid.UUID(edition.id),
                region=edition.region,
                physical_format=edition.physical_format,
                format_words=(
                    REGISTRY_WORDS.get(edition.physical_format)
                    if edition.physical_format is not None
                    else None
                ),
                cart_id=edition.cart_id,
            )
            if edition
            else None,
            agrees=note.agrees,
            note=note.note,
        )

    @router.get("/disagreements", response_model=DisagreementsOut)
    async def list_disagreements(
        session: AsyncSession = Depends(get_session),
    ) -> DisagreementsOut:
        """Owner-recorded copies the registry contradicts."""
        return DisagreementsOut(
            items=[
                DisagreementOut(
                    **{**found.__dict__, "item_id": uuid.UUID(found.item_id)}
                )
                for found in await disagreements(session)
            ]
        )

    @router.get("/status", response_model=StatusOut)
    async def status(session: AsyncSession = Depends(get_session)) -> StatusOut:
        """The latest run per source, and the catalogue's totals."""
        runs = await latest_runs(session)
        streaks = await failure_streaks(session)
        sources = []
        for source, kind in (
            *((key, "store") for key in STORES),
            *((key, "registry") for key in STATUS_REGISTRY_SOURCES),
            ("igdb_platform", "platform"),
            ("resolve", "resolve"),
        ):
            failures = streaks.get(source, 0)
            run = runs.get(source)
            sources.append(
                SourceStatus(
                    source=source,
                    name=SOURCE_NAMES[source],
                    kind=kind,
                    last_run=run_out(run) if run else None,
                    consecutive_failures=failures,
                    needs_attention=failures >= NEEDS_ATTENTION_AFTER,
                )
            )
        totals = await count_live(session)
        totals["cached_games"] = scalar_count(
            await session.scalar(select(func.count()).select_from(CatalogueGame))
        )
        # Needs match: decided by nobody yet. Unresolved: never searched.
        totals["pending_keys"] = scalar_count(
            await session.scalar(
                select(func.count())
                .select_from(CatalogueMatch)
                .where(*_waiting_on_a_human())
            )
        )
        totals["unresolved_keys"] = await count_pending(session)
        totals["keys_without_platform"] = scalar_count(
            await session.scalar(
                select(func.count(StoreListing.title_normalized.distinct())).where(
                    StoreListing.platform_id.is_(None),
                    StoreListing.platform.is_(None),
                    StoreListing.is_game.is_(True),
                    StoreListing.availability != "archived",
                    # Ignored under platform 0: decided, so not waiting.
                    StoreListing.title_normalized.not_in(
                        select(CatalogueMatch.title_normalized).where(
                            CatalogueMatch.platform_id == 0
                        )
                    ),
                )
            )
        )
        totals["disagreements"] = len(await disagreements(session))
        # Registry titles IGDB's Switch list could not name: hidden on purpose.
        totals["switch1_unmatched"] = await count_unmatched(session)
        return StatusOut(sources=sources, totals=totals)

    return router
