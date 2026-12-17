from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit

import pytest
from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import Depends, FastAPI, Request
from fastapi.testclient import TestClient
from starlette.middleware.sessions import SessionMiddleware

from auth import AuthDeps, admin_identity, install, is_allowed
from config import Config
from core.auth import require_admin

BASE = Config(
    google_client_id="client-id",
    google_client_secret="client-secret",
    session_secret="session-secret",
    admin_email="admin@example.com",
    frontend_url="https://joey-haas.dev",
    database_url="postgresql://u:p@host-pooler.neon.tech/neondb",
    database_url_direct="postgresql://u:p@host.neon.tech/neondb",
)

VALID = {"email": "admin@example.com", "email_verified": True, "sub": "123"}


def test_verified_matching_email_is_allowed():
    assert is_allowed(VALID, BASE) is True


def test_email_comparison_ignores_case_and_whitespace():
    assert is_allowed({**VALID, "email": "  ADMIN@Example.COM "}, BASE) is True


def test_unverified_email_is_denied():
    # The single most important case here: without this check, an unverified
    # Google account asserting the admin's address would sign in successfully.
    assert is_allowed({**VALID, "email_verified": False}, BASE) is False


def test_missing_email_verified_is_denied():
    userinfo = {"email": "admin@example.com", "sub": "123"}
    assert is_allowed(userinfo, BASE) is False


def test_truthy_but_non_true_email_verified_is_denied():
    # Guards against a loose truthiness check: the string "false" is truthy.
    assert is_allowed({**VALID, "email_verified": "false"}, BASE) is False


def test_different_email_is_denied():
    assert is_allowed({**VALID, "email": "someone@else.com"}, BASE) is False


def test_empty_userinfo_is_denied():
    assert is_allowed({}, BASE) is False


def test_sub_pinning_allows_matching_sub():
    config = Config(**{**BASE.__dict__, "admin_google_sub": "123"})
    assert is_allowed(VALID, config) is True


def test_sub_pinning_denies_wrong_sub_even_with_matching_email():
    config = Config(**{**BASE.__dict__, "admin_google_sub": "999"})
    assert is_allowed(VALID, config) is False


@pytest.mark.parametrize("sub", [None, "", "  "])
def test_blank_sub_pin_falls_back_to_email_only(sub):
    config = Config(**{**BASE.__dict__, "admin_google_sub": sub})
    assert is_allowed(VALID, config) is True


def build_client(config=BASE):
    app = FastAPI()
    app.add_middleware(
        SessionMiddleware,
        secret_key=config.session_secret,
        max_age=2_592_000,
        same_site="lax",
        https_only=True,
    )
    install(app, AuthDeps(config))
    return TestClient(app, base_url="https://testserver")


def sign_in(client, userinfo=None, extra_token_fields=None):
    """Drives the callback with Google's token exchange mocked."""
    token = {"userinfo": userinfo if userinfo is not None else VALID}
    if extra_token_fields:
        token.update(extra_token_fields)
    with patch("auth.OAuth.create_client") as create_client:
        create_client.return_value.authorize_access_token = AsyncMock(
            return_value=token
        )
        return client.get("/api/auth/callback", follow_redirects=False)


def test_me_without_session_is_401():
    client = build_client()
    assert client.get("/api/auth/me").status_code == 401


def test_quiet_me_without_session_is_200_signed_out():
    client = build_client()
    response = client.get("/api/auth/me?quiet=1")
    assert response.status_code == 200
    assert response.json() == {"signed_in": False}


def test_quiet_me_with_session_names_the_admin():
    client = build_client()
    sign_in(client)
    body = client.get("/api/auth/me?quiet=1").json()
    assert body == {"email": "admin@example.com", "signed_in": True}


def test_callback_rejects_disallowed_account_without_creating_session():
    client = build_client()
    response = sign_in(
        client, {"email": "someone@else.com", "email_verified": True, "sub": "9"}
    )

    assert response.status_code == 302
    assert "error=access_denied" in response.headers["location"]
    assert client.get("/api/auth/me").status_code == 401


def test_callback_accepts_allowed_account_and_creates_session():
    client = build_client()
    response = sign_in(client)

    assert response.status_code == 302
    assert response.headers["location"] == "https://joey-haas.dev/admin"

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json() == {"email": "admin@example.com"}


def test_session_cookie_carries_security_flags():
    client = build_client()
    raw = sign_in(client).headers.get("set-cookie", "").lower()
    assert "httponly" in raw
    assert "samesite=lax" in raw
    assert "secure" in raw


def test_logout_clears_the_session():
    client = build_client()
    sign_in(client)

    assert client.get("/api/auth/me").status_code == 200
    response = client.post("/api/auth/logout")
    assert response.status_code == 204
    assert response.content == b""
    assert client.get("/api/auth/me").status_code == 401


def test_session_never_contains_a_token():
    # The session cookie is signed, not encrypted: anything placed in it is
    # readable by whoever holds the cookie. This asserts we put nothing
    # sensitive there even when Google hands us tokens.
    client = build_client()
    response = sign_in(
        client,
        extra_token_fields={
            "access_token": "SECRETACCESSTOKEN",
            "id_token": "SECRETIDTOKEN",
        },
    )

    raw = response.headers.get("set-cookie", "")
    assert "SECRETACCESSTOKEN" not in raw
    assert "SECRETIDTOKEN" not in raw


def build_guarded_client(config=BASE):
    """The auth routes plus one admin-only route, with the allowlist on
    app.state as main.py sets it."""
    app = FastAPI()
    app.add_middleware(
        SessionMiddleware, secret_key=config.session_secret, https_only=True
    )
    install(app, AuthDeps(config))
    app.state.admin_identity = admin_identity(config)

    @app.get("/api/guarded", dependencies=[Depends(require_admin)])
    async def guarded():
        return {"ok": True}

    return TestClient(app, base_url="https://testserver"), app


def test_admin_identity_lowercases_and_pins_only_when_set():
    assert admin_identity(BASE) == ("admin@example.com", None)
    pinned = Config(**{**BASE.__dict__, "admin_google_sub": " 123 "})
    assert admin_identity(pinned) == ("admin@example.com", "123")


def test_a_session_matching_the_allowlist_passes():
    client, _ = build_guarded_client()
    sign_in(client)
    assert client.get("/api/guarded").status_code == 200
    assert client.get("/api/auth/me").status_code == 200


def test_a_session_issued_before_the_admin_email_changed_is_ended():
    client, app = build_guarded_client()
    sign_in(client)
    app.state.admin_identity = ("new-admin@example.com", None)

    assert client.get("/api/guarded").status_code == 401
    # Cleared, not just refused: restoring the old value does not revive it.
    app.state.admin_identity = admin_identity(BASE)
    assert client.get("/api/auth/me").status_code == 401


def test_pinning_the_google_sub_ends_a_session_for_another_account():
    client, app = build_guarded_client()
    sign_in(client)  # sub 123
    app.state.admin_identity = ("admin@example.com", "999")
    assert client.get("/api/auth/me").status_code == 401


def test_the_production_app_holds_sessions_to_the_allowlist():
    """session_admin accepts any session on an app without admin_identity
    (every test app), so main.py must always set it. main.py cannot be
    imported here (it loads config at import), so its source is read."""
    from pathlib import Path

    source = (Path(__file__).parent.parent / "main.py").read_text()
    assert "app.state.admin_identity = admin_identity(config)" in source


GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
DENIED = "https://joey-haas.dev/admin?error=access_denied"


def with_session_probe(client):
    """Adds a route that echoes the session's user, to read what was stored."""

    @client.app.get("/probe/session")
    async def probe(request: Request):
        return {"user": request.session.get("user")}

    return client


def fake_metadata():
    return patch(
        "authlib.integrations.starlette_client.apps.StarletteOAuth2App"
        ".load_server_metadata",
        new=AsyncMock(
            return_value={
                "issuer": "https://accounts.google.com",
                "authorization_endpoint": GOOGLE_AUTH_URL,
                "token_endpoint": "https://oauth2.googleapis.com/token",
                "jwks_uri": "https://www.googleapis.com/oauth2/v3/certs",
            }
        ),
    )


def test_login_redirects_to_google_and_stores_state_in_the_session():
    client = build_client()
    with fake_metadata():
        response = client.get("/api/auth/login", follow_redirects=False)

    assert response.status_code == 302
    location = response.headers["location"]
    assert location.startswith(GOOGLE_AUTH_URL + "?")
    query = {k: v[0] for k, v in parse_qs(urlsplit(location).query).items()}
    assert query["client_id"] == "client-id"
    assert query["redirect_uri"] == "https://testserver/api/auth/callback"
    assert query["response_type"] == "code"
    assert query["scope"] == "openid profile email"
    assert query["state"]
    assert query["nonce"]
    assert "session=" in response.headers.get("set-cookie", "")


@pytest.mark.parametrize(
    "userinfo",
    [
        {**VALID, "email_verified": False},
        {"email": "admin@example.com", "sub": "123"},
    ],
)
def test_callback_rejects_unverified_email(userinfo):
    client = build_client()
    response = sign_in(client, userinfo)

    assert response.status_code == 302
    assert response.headers["location"] == DENIED
    assert client.get("/api/auth/me").status_code == 401


def test_callback_rejects_a_sub_that_differs_from_the_pinned_one():
    client = build_client(Config(**{**BASE.__dict__, "admin_google_sub": "999"}))
    response = sign_in(client)

    assert response.status_code == 302
    assert response.headers["location"] == DENIED
    assert client.get("/api/auth/me").status_code == 401


def test_callback_rejects_a_token_without_userinfo():
    client = build_client()
    with patch("auth.OAuth.create_client") as create_client:
        create_client.return_value.authorize_access_token = AsyncMock(
            return_value={"access_token": "x"}
        )
        missing = client.get("/api/auth/callback", follow_redirects=False)
    empty = sign_in(client, {})

    for response in (missing, empty):
        assert response.status_code == 302
        assert response.headers["location"] == DENIED
    assert client.get("/api/auth/me").status_code == 401


def test_a_failed_token_exchange_is_denied_and_clears_the_session():
    client = with_session_probe(build_client())
    sign_in(client)
    assert client.get("/api/auth/me").status_code == 200

    with patch("auth.OAuth.create_client") as create_client:
        create_client.return_value.authorize_access_token = AsyncMock(
            side_effect=OAuthError(error="mismatching_state")
        )
        response = client.get("/api/auth/callback", follow_redirects=False)

    assert response.status_code == 302
    assert response.headers["location"] == DENIED
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/probe/session").json() == {"user": None}


def test_a_rejected_sign_in_clears_an_existing_session():
    client = with_session_probe(build_client())
    sign_in(client)
    assert client.get("/api/auth/me").status_code == 200

    response = sign_in(client, {**VALID, "email_verified": False})

    assert response.status_code == 302
    assert response.headers["location"] == DENIED
    assert client.get("/probe/session").json() == {"user": None}
    assert client.get("/api/auth/me").status_code == 401


def test_sign_in_stores_only_the_sub_and_email_in_the_session():
    client = with_session_probe(build_client())
    sign_in(client, extra_token_fields={"access_token": "SECRET"})
    assert client.get("/probe/session").json() == {
        "user": {"sub": "123", "email": "admin@example.com"}
    }


def test_me_without_session_says_not_authenticated():
    response = build_client().get("/api/auth/me")
    assert response.status_code == 401
    assert response.json() == {"detail": "Not authenticated"}


def test_logout_empties_the_session_and_is_idempotent():
    client = with_session_probe(build_client())
    sign_in(client)

    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/probe/session").json() == {"user": None}
    assert client.post("/api/auth/logout").status_code == 204


def test_the_oauth_client_is_registered_once_per_app_not_per_request():
    real_register = OAuth.register
    with patch.object(
        OAuth, "register", autospec=True, side_effect=real_register
    ) as register:
        client = build_client()
        assert register.call_count == 1

        with fake_metadata():
            for _ in range(3):
                client.get("/api/auth/login", follow_redirects=False)
        sign_in(client)
        sign_in(client)
        assert register.call_count == 1

        build_client()
        assert register.call_count == 2
