"""Admin authentication for the API: the session check and the nightly job token."""

from __future__ import annotations

import logging
import secrets

from fastapi import HTTPException, Request

from auth import session_admin

logger = logging.getLogger(__name__)


# The only routes the nightly workflow's bearer token opens (Spine Next
# spec, A2): (method, route template), templates including the router
# prefix. Matching on the template FastAPI routed to, not the raw URL, so a
# trailing slash or root_path cannot widen it. tests/test_job_token.py pins
# this set; changing it means changing that test.
JOB_ROUTES: frozenset[tuple[str, str]] = frozenset(
    {
        ("POST", "/api/physical/refresh-registry"),
        ("POST", "/api/physical/refresh"),
        ("POST", "/api/physical/refresh-switch1"),
        ("POST", "/api/physical/resolve"),
        ("POST", "/api/recommendations/generate"),
        ("GET", "/api/physical/status"),
        ("GET", "/api/physical/stores/{key}/html-skip"),
        ("POST", "/api/physical/stores/{key}/ingest"),
        ("POST", "/api/analytics/rollup"),
        ("POST", "/api/comics/refresh"),
        ("POST", "/api/comics/issues/sync"),
        ("POST", "/api/comics/tags/generate"),
        ("POST", "/api/weather/refresh"),
        ("POST", "/api/closet/jobs/tag"),
        ("POST", "/api/closet/jobs/week"),
        ("POST", "/api/closet/jobs/plan"),
        ("POST", "/api/closet/jobs/opinion"),
        ("GET", "/api/closet/jobs/cutouts/pending"),
        ("GET", "/api/closet/jobs/cutouts/{garment_id}/photo"),
        ("POST", "/api/closet/jobs/cutouts/summary"),
        ("POST", "/api/closet/jobs/cutouts/{garment_id}"),
        ("POST", "/api/intake/jobs/nightly"),
        ("POST", "/api/watching/jobs/pool"),
        ("POST", "/api/watching/jobs/queue"),
    }
)


def _job_route(request: Request) -> str | None:
    """The routed template when it is a job route, else None."""
    path = getattr(request.scope.get("route"), "path", None)
    return path if (request.method, path) in JOB_ROUTES else None


def _job_token_route(request: Request) -> str | None:
    """The matched job route when the bearer token is valid for it, else None."""
    expected = getattr(request.app.state, "job_token", None)
    route = _job_route(request)
    if not expected or route is None:
        return None
    scheme, _, presented = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not presented:
        return None
    return (
        route if secrets.compare_digest(presented.encode(), expected.encode()) else None
    )


def require_admin(request: Request) -> None:
    """Rejects anyone without the admin session.

    Declared as a router-level dependency rather than called inside each route.
    FastAPI solves dependencies before validating path, query, and body
    parameters, so an unauthenticated caller gets 401 and never 422 -- it cannot
    probe the request schema, and cannot learn whether an id exists by comparing
    a 401 against a 404.

    The nightly workflow is the one other caller: a bearer token equal to
    JOB_TOKEN passes on JOB_ROUTES and nowhere else. A session is checked
    first, so nothing changes for the owner. The session is re-checked
    against the allowlist on every request (auth.session_admin).
    """
    if session_admin(request) is not None:
        return
    if (route := _job_token_route(request)) is not None:
        # Never the token: the method and route only.
        logger.info("job token accepted: %s %s", request.method, route)
        return
    raise HTTPException(status_code=401, detail="Not authenticated")
