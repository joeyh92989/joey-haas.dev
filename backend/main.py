"""Personal site API.

Serves the authenticated and dynamic parts of the site. Public page content is
static and ships in the frontend bundle, so no endpoint here is on the critical
path for a visitor. Individual personal projects can be mounted here later as
routers (one module per project).
"""

import asyncio
import logging

import httpx2
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from starlette.middleware.sessions import SessionMiddleware

import submissions_admin
from analytics.routes import AnalyticsDeps, site_stats_router, track_router
from analytics.routes import install as install_analytics
from auth import AuthDeps, admin_identity
from auth import install as install_auth
from closet import insights_routes as closet_insights_routes
from closet import looks_routes, trips_routes
from closet.fitcheck_routes import FitcheckDeps
from closet.fitcheck_routes import install as install_closet_fitcheck
from closet.review_routes import ReviewDeps
from closet.review_routes import install as install_closet_review
from closet.routes import install as install_closet_wardrobe
from closet.today.deps import TodayDeps
from closet.today.routes import install as install_closet_today
from closet.wardrobe.deps import ClosetDeps
from comics.routes import ComicsDeps
from comics.routes import install as install_comics
from config import allowed_origins, configure_logging, load_config
from core.middleware.errors import add_json_errors
from core.middleware.origin_check import add_origin_check
from core.middleware.public_cache import add_public_cache
from db import create_engine_and_sessionmaker, engine_lifespan
from e2e_login import mount_e2e_login
from http_pool import pool_lifespan
from intake.budget import UsageRecorder
from intake.routes import IntakeDeps
from intake.routes import install as install_intake
from llm import build_free_provider, build_judgement_provider, build_provider
from physical_routes import PhysicalDeps
from physical_routes import install as install_physical
from physical_sources.limits import REQUEST_TIMEOUT_SECONDS, USER_AGENT
from public.deps import PublicDeps
from public.routes import install as install_public
from recommendations_routes import RecommendationsDeps
from recommendations_routes import install as install_recommendations
from schema_check import verify_schema_is_current
from shelf import items_routes, journal_routes, picker_routes
from shelf import lists as shelf_lists
from sources.metron import MetronClient
from sources.registry import build_registry, configured_sources
from submissions import SubmissionsDeps
from submissions import install as install_submissions
from version_route import create_version_router
from watch_disc_routes import install as install_watch_discs
from watch_rate_routes import install as install_watch_rate
from watch_routes import WatchDeps
from watch_routes import install as install_watch
from watching_pool_routes import PoolDeps
from watching_pool_routes import install as install_watching_pool
from watching_queue_admin_routes import QueueAdminDeps
from watching_queue_admin_routes import install as install_watching_queue_admin
from watching_queue_routes import QueueDeps
from watching_queue_routes import install as install_watching_queue
from weather_routes import WeatherDeps
from weather_routes import install as install_weather

configure_logging()
logger = logging.getLogger(__name__)

config = load_config()

# Refuse to serve against a schema this code does not expect. A forgotten
# migration fails here, loudly, rather than surfacing later as a confusing
# query error. This is what makes manual migrations safe.
verify_schema_is_current(config)

# One engine for the process. The pool is what makes Neon's connection limit
# survivable; a per-request engine would exhaust it.
engine, session_factory = create_engine_and_sessionmaker(config.database_url)

# One recorder for every provider: it counts model calls per Pacific day in its
# own sessions, so a rolled-back request still leaves its calls counted.
recorder = UsageRecorder(session_factory)

# Source credentials are checked lazily, so a missing one cannot stop the
# service booting. This line is what keeps that safe: a mistyped key shows up
# here as an absence at startup rather than only when someone first tries a
# lookup and gets a 503 they have to go digging for.
registry = build_registry(config)
configured = configured_sources(registry)
if config.google_sheets_api_key:
    configured.append("sheets")
logger.info("metadata sources configured: %s", ", ".join(configured) or "none")

# The schema lists every admin and job route, so production serves none of
# it (config.docs_enabled).
# FastAPI's own defaults when docs are on; None switches each endpoint off.
app = FastAPI(
    title="joey-haas.dev API",
    lifespan=pool_lifespan(engine_lifespan(engine)),
    docs_url="/docs" if config.docs_enabled else None,
    redoc_url="/redoc" if config.docs_enabled else None,
    openapi_url="/openapi.json" if config.docs_enabled else None,
)

# require_admin reads the job token from here (Spine Next spec, K1), so the
# five routers keep their signatures. An app that never sets it -- every test
# app -- has no token and accepts sessions only.
app.state.job_token = config.job_token
# Every request's session is held to today's allowlist (auth.session_admin).
app.state.admin_identity = admin_identity(config)
# core.deps.get_session reads the session factory from here.
app.state.session_factory = session_factory

# Signed, HttpOnly, Secure, SameSite=Lax. Thirty days.
#
# joey-haas.dev and api.joey-haas.dev share a registrable domain, so browsers
# treat requests between them as same-site and send this cookie on XHR. That is
# only true because of the custom domain: onrender.com is on the Public Suffix
# List, which made cookie-based sessions impossible there.
app.add_middleware(
    SessionMiddleware,
    secret_key=config.session_secret,
    max_age=2_592_000,
    same_site="lax",
    https_only=True,
)

# Inside CORS (added before it), so an unhandled error's 500 still carries
# Access-Control-Allow-Origin and the SPA can read it (core/middleware/errors.py).
add_json_errors(app)
# Cache-Control and an ETag on the public reads (core/middleware/public_cache.py).
add_public_cache(app)
# Inside CORS too: a state-changing request from a foreign browser origin is
# refused, which SameSite=Lax alone does not do for *.joey-haas.dev.
add_origin_check(app, allowed_origins(config))

# An explicit allowlist, not a regex.
#
# The previous rule matched any https://*.onrender.com with credentials
# enabled, which would have let any application hosted on Render make
# credentialed requests to this API once a session cookie existed.
#
# allowed_origins() adds the Vite dev origin only when the frontend is itself
# local, so production carries no standing grant to localhost.
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(config),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)

install_auth(app, AuthDeps(config))
# Local only: mounts nothing unless E2E_TEST_LOGIN=1 on a localhost frontend.
mount_e2e_login(app, config)
# One cache for the admin read and the public site-stats read, so the
# nightly rollup's clear refreshes both, and so does hiding or deleting an
# item or a list, or renaming a list (the public read names their pages only
# while they are public).
analytics_deps = AnalyticsDeps(secret=config.session_secret)
summary_cache = analytics_deps.cache
items_routes.install(
    app,
    items_routes.ItemsDeps(registry=registry, on_visibility_change=summary_cache.clear),
)
install_intake(
    app,
    IntakeDeps(
        registry=registry,
        config=config,
        provider_factory=lambda: build_provider(config, recorder),
    ),
)
install_watch(app, WatchDeps(registry=registry))
install_watching_pool(app, PoolDeps(registry=registry, lock=asyncio.Lock()))
install_watch_discs(app)
install_watch_rate(app)
install_watching_queue(app, QueueDeps(lock=asyncio.Lock()))
install_watching_queue_admin(app, QueueAdminDeps(registry=registry))
app.include_router(picker_routes.router)
app.include_router(journal_routes.router)
shelf_lists.install(
    app, shelf_lists.ListsDeps(on_visibility_change=summary_cache.clear)
)
install_analytics(app, analytics_deps)


def physical_http_client() -> httpx2.AsyncClient:
    """The client the catalogue reads stores and the registry with: a
    descriptive User-Agent, redirects followed (four stores move to www.)."""
    return httpx2.AsyncClient(
        headers={"User-Agent": USER_AGENT},
        timeout=REQUEST_TIMEOUT_SECONDS,
        follow_redirects=True,
    )


# One write lock for the catalogue: a store refresh and Radar's generate
# never run at once.
app.state.catalogue_lock = asyncio.Lock()
install_physical(
    app,
    PhysicalDeps(
        registry=registry,
        http_client_factory=physical_http_client,
        sheets_key=config.google_sheets_api_key,
    ),
)
install_recommendations(
    app,
    RecommendationsDeps(
        registry=registry,
        provider_factory=lambda: build_provider(config, recorder),
    ),
)
# The comics refreshes have their own lock: they write only comic rows.
install_comics(
    app,
    ComicsDeps(
        registry=registry,
        lock=asyncio.Lock(),
        # The tag job is nightly: the free chain only, never the paid link.
        provider_factory=lambda: build_free_provider(config, recorder),
        metron=MetronClient(config.metron_token),
    ),
)
# The forecast job: NWS is read by its route alone, with the same client (NWS
# asks for an identifying User-Agent); its own lock.
install_weather(app, WeatherDeps(http_client=physical_http_client, lock=asyncio.Lock()))
# The Closet: garments, photos, profile and the tag queue. Its own lock: the
# tag job writes only garment rows. The model is built per run.
install_closet_wardrobe(
    app,
    ClosetDeps(
        provider_factory=lambda: build_provider(config, recorder),
        lock=asyncio.Lock(),
    ),
)
# Today: the day's outfit plan, Wore this and the nightly plan. Its own lock
# for the plan job; one model call per plan, built per call.
install_closet_today(
    app,
    TodayDeps(
        provider_factory=lambda: build_provider(config, recorder),
        lock=asyncio.Lock(),
        judgement_factory=lambda: build_judgement_provider(config, recorder),
    ),
)
# Review: the cull's deck, its outcomes, the season turn and the Sunday
# opinion job. Its own lock for the job; one model call per run.
install_closet_review(
    app,
    ReviewDeps(
        provider_factory=lambda: build_provider(config, recorder),
        lock=asyncio.Lock(),
    ),
)
# Insights: wear, price and plan figures, read-only, no model call (#839).
app.include_router(closet_insights_routes.router)
# Saved looks: list, save, edit and delete (#835); no model call.
app.include_router(looks_routes.router)
# Saved trips: CRUD, plan, swap and check (#846); no model call, writes only
# closet_trips.
app.include_router(trips_routes.router)
# Fit check: a product link against the closet (#842); one photo tag call per
# check, built per call, nothing written.
install_closet_fitcheck(
    app, FitcheckDeps(provider_factory=lambda: build_provider(config, recorder))
)
app.include_router(submissions_admin.router)
# The three unauthenticated routers. Every query in the public one filters on
# is_public, so the gate is the data rather than the caller. The site-stats
# read serves the analytics summary with its public reductions, cached for an
# hour. The beacon only writes: a validated path, referrer and device under a
# daily-salted visitor hash, capped per IP per day, answering 204 whatever it
# does.
install_public(app, PublicDeps())
app.include_router(site_stats_router)
app.include_router(track_router)
# A visitor's game suggestion: guarded write, held for moderation, never
# served back publicly.
install_submissions(app, SubmissionsDeps(secret=config.session_secret))


app.include_router(create_version_router())


class HealthOut(BaseModel):
    status: str


@app.get("/api/health", response_model=HealthOut)
async def health() -> HealthOut:
    """Liveness probe. Target of scripts/smoke.sh."""
    return HealthOut(status="ok")
