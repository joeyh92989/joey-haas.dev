"""#377, #997: every mounted route declares a response model, or is on an
explained allowlist, and the models carry the keys today's bodies do.

The spec comes from `main.app` itself, so a route added to any router is
scanned without anyone remembering to add it here. A new route with no model
fails `test_every_route_is_modelled_or_allowlisted` until it declares one or is
added to NO_JSON_MODEL with a reason.
"""

from __future__ import annotations

import importlib
import sys

import pytest

# (method, path) -> why the 2xx answer carries no JSON schema of ours.
NO_JSON_MODEL = {
    # Redirects.
    ("get", "/api/auth/login"): "redirect to Google",
    ("get", "/api/auth/callback"): "302 redirects only",
    # 204: no body to model.
    ("post", "/api/auth/logout"): "204",
    ("post", "/api/auth/test-login"): "204 (mounted only with E2E_TEST_LOGIN=1)",
    ("post", "/api/track"): "204 beacon",
    ("post", "/api/picker/events"): "204",
    ("delete", "/api/picker/events/{item_id}/never"): "204",
    ("delete", "/api/picker/events/{item_id}/skipped"): "204",
    ("delete", "/api/items/{item_id}"): "204",
    ("delete", "/api/items/{item_id}/sessions/{session_id}"): "204",
    ("delete", "/api/lists/{list_id}"): "204",
    ("delete", "/api/closet/days/{day}"): "204",
    ("delete", "/api/closet/wore/{day}"): "204",
    ("delete", "/api/closet/feedback/{feedback_id}"): "204",
    ("delete", "/api/closet/garments/{garment_id}"): "204",
    ("delete", "/api/closet/looks/{look_id}"): "204",
    ("delete", "/api/closet/trips/{trip_id}"): "204",
    ("delete", "/api/intake/sittings/{sitting_id}"): "204",
    ("delete", "/api/intake/sittings/{sitting_id}/photos/{photo_id}"): "204",
    # Bytes, not JSON.
    ("get", "/api/closet/garments/{garment_id}/image"): "WebP bytes or a 304",
    ("get", "/api/closet/jobs/cutouts/{garment_id}/photo"): "WebP bytes",
    ("get", "/api/intake/photos/{photo_id}/image"): "image thumbnail bytes",
    # Free-form dicts: the response is a plain dict[str, Any] with no model.
    ("get", "/api/intake/counts"): "free-form dict",
    ("get", "/api/intake/status"): "free-form dict",
    # A fixed acknowledgement, deliberately identical whether stored or dropped.
    ("post", "/api/public/submissions"): "constant {ok: true} 202",
}

_ENV = {
    "GOOGLE_CLIENT_ID": "test",
    "GOOGLE_CLIENT_SECRET": "test",
    "SESSION_SECRET": "x" * 32,
    "ADMIN_EMAIL": "admin@example.com",
    "FRONTEND_URL": "http://localhost:5173",
    "DATABASE_URL": "postgresql://user:pw@localhost:5432/none",
    "DATABASE_URL_DIRECT": "postgresql://user:pw@localhost:5432/none",
    # Mounts the local-only test sign-in too, so it is scanned like the rest.
    "E2E_TEST_LOGIN": "1",
}


@pytest.fixture(scope="module")
def spec() -> dict:
    """The OpenAPI document of the real app. Importing main reads the
    environment and checks the database schema at import time; both are stood
    in for here, since only the route table is wanted."""
    import schema_check

    with pytest.MonkeyPatch.context() as patch:
        for name, value in _ENV.items():
            patch.setenv(name, value)
        patch.setattr(schema_check, "verify_schema_is_current", lambda config: None)
        sys.modules.pop("main", None)
        main = importlib.import_module("main")
        try:
            return main.app.openapi()
        finally:
            sys.modules.pop("main", None)


def _ok(op: dict) -> dict:
    return next(r for code, r in op["responses"].items() if code.startswith("2"))


def _has_json_model(op: dict) -> bool:
    schema = _ok(op).get("content", {}).get("application/json", {}).get("schema")
    if not schema:
        return False
    # A free-form object (no properties, no $ref) pins no keys.
    free_form = schema.get("type") == "object" and "properties" not in schema
    return not free_form


def _operations(spec: dict):
    for path, item in spec["paths"].items():
        for method, op in item.items():
            yield (method, path), op


def test_every_route_is_modelled_or_allowlisted(spec):
    operations = dict(_operations(spec))
    assert len(operations) > 100, "the app's routes did not load"
    unmodelled = {key for key, op in operations.items() if not _has_json_model(op)}
    missing = sorted(unmodelled - NO_JSON_MODEL.keys())
    assert not missing, (
        f"declare a response model, or allowlist with a reason: {missing}"
    )
    stale = sorted(NO_JSON_MODEL.keys() - unmodelled)
    assert not stale, f"allowlisted but now modelled or gone, remove: {stale}"


def test_the_models_name_todays_keys(spec):
    schemas = spec["components"]["schemas"]
    assert set(schemas["VersionOut"]["properties"]) == {"commit"}
    assert set(schemas["RollupOut"]["properties"]) == {"days", "deleted"}
    assert set(schemas["AdminSummaryOut"]["properties"]) == {
        "range", "start", "end", "views", "visitors", "views_per_visitor",
        "best_day", "series", "pages", "referrers", "referrers_other",
        "devices", "live_since",
    }  # fmt: skip
    assert set(schemas["AdminBestDayOut"]["properties"]) == {
        "day", "views", "referrer",
    }  # fmt: skip
