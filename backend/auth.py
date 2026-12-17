"""Google OpenID Connect sign-in for the single admin account."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import dataclass, field

from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse, Response

from config import Config
from core.deps import state_of
from misc_schemas import MeOut

logger = logging.getLogger(__name__)

GOOGLE_METADATA_URL = "https://accounts.google.com/.well-known/openid-configuration"


def is_allowed(userinfo: Mapping[str, object], config: Config) -> bool:
    """Whether this Google identity may sign in.

    Three conditions, all required:

    1. Google asserts the address is verified. Without this, an unverified
       account claiming the admin's address would pass. The check is against
       the literal True rather than truthiness, because the string "false" is
       truthy.
    2. The address matches ADMIN_EMAIL, compared case-insensitively after
       stripping whitespace.
    3. If ADMIN_GOOGLE_SUB is configured, the immutable Google subject
       identifier matches too. Google's documentation is explicit that `sub`,
       not `email`, is the stable identifier for an account.
    """
    if userinfo.get("email_verified") is not True:
        return False

    email = str(userinfo.get("email") or "").strip().lower()
    if not email or email != config.admin_email.strip().lower():
        return False

    pinned_sub = (config.admin_google_sub or "").strip()
    if pinned_sub:
        return str(userinfo.get("sub") or "") == pinned_sub

    return True


def admin_identity(config: Config) -> tuple[str, str | None]:
    """The allowlist a session is held to: the email, lower-cased, and the
    pinned Google subject when ADMIN_GOOGLE_SUB is set. main.py stores it on
    app.state for session_admin."""
    sub = (config.admin_google_sub or "").strip()
    return config.admin_email.strip().lower(), sub or None


def session_admin(request: Request) -> dict | None:
    """The session's admin, re-checked against today's allowlist.

    The session is a signed cookie that lasts thirty days, and before this it
    was trusted for all of them: changing ADMIN_EMAIL or pinning
    ADMIN_GOOGLE_SUB did not end a session issued under the old values. Now a
    session that no longer matches loses its user and is treated as signed out.

    An app with no admin_identity on its state accepts any session. That is
    every test app; main.py always sets it.
    """
    user = request.session.get("user")
    if not user:
        return None
    identity = getattr(request.app.state, "admin_identity", None)
    if identity is None:
        return user
    email, sub = identity
    if str(user.get("email") or "").strip().lower() != email or (
        sub is not None and str(user.get("sub") or "") != sub
    ):
        logger.warning("Ended a session that no longer matches the allowlist")
        # The user only: a sign-in in progress keeps Authlib's state keys.
        request.session.pop("user", None)
        return None
    return user


@dataclass
class AuthDeps:
    """What the auth routes need: the configuration and the Authlib `OAuth`
    object with Google registered. One per app, built in `main.py`."""

    config: Config
    oauth: OAuth = field(init=False)

    def __post_init__(self) -> None:
        self.oauth = OAuth()
        self.oauth.register(
            name="google",
            client_id=self.config.google_client_id,
            client_secret=self.config.google_client_secret,
            server_metadata_url=GOOGLE_METADATA_URL,
            client_kwargs={"scope": "openid profile email"},
        )


def get_deps(request: Request) -> AuthDeps:
    return state_of(request, "auth", "auth.install(app, ...)")


router = APIRouter(prefix="/api/auth", tags=["auth"])


# response_model=None: Authlib answers with a redirect to Google.
@router.get("/login", response_model=None)
async def login(request: Request, deps: AuthDeps = Depends(get_deps)):
    """Redirects to Google. Authlib stores state and nonce in the session."""
    google = deps.oauth.create_client("google")
    redirect_uri = str(request.url_for("callback"))
    return await google.authorize_redirect(request, redirect_uri)


# response_model=None: every outcome is a 302 redirect.
@router.get("/callback", name="callback", response_model=None)
async def callback(request: Request, deps: AuthDeps = Depends(get_deps)):
    """Completes sign-in.

    Authlib verifies the ID token's signature, issuer, audience, expiry,
    and nonce before this code runs. What remains ours is deciding who is
    allowed and what the session records.
    """
    denied = f"{deps.config.frontend_url}/admin?error=access_denied"
    google = deps.oauth.create_client("google")
    try:
        token = await google.authorize_access_token(request)
    except OAuthError:
        logger.warning("OAuth callback failed during token exchange")
        request.session.clear()
        return RedirectResponse(denied, status_code=302)

    userinfo = token.get("userinfo") or {}
    if not is_allowed(userinfo, deps.config):
        logger.warning(
            "Rejected sign-in attempt for %r", userinfo.get("email", "<none>")
        )
        request.session.clear()
        return RedirectResponse(denied, status_code=302)

    # Only these two fields. The cookie is signed, not encrypted, so its
    # contents are readable by whoever holds it.
    request.session["user"] = {
        "sub": str(userinfo["sub"]),
        "email": str(userinfo["email"]),
    }
    # Logged so ADMIN_GOOGLE_SUB can be set for the hardened check.
    logger.info("Admin signed in. sub=%s", userinfo["sub"])
    return RedirectResponse(f"{deps.config.frontend_url}/admin", status_code=302)


@router.get("/me", response_model=MeOut)
async def me(request: Request, quiet: bool = False):
    """Reports the signed-in admin, or 401.

    `?quiet=1` is for the public pages' session check: signed out answers
    200 `{"signed_in": false}` instead of 401, because a 401 on every
    public page load is logged to the browser console as an error. A
    signed-in answer also carries `signed_in: true`. Without the
    parameter the route is unchanged.
    """
    user = session_admin(request)
    if not user:
        if quiet:
            return {"signed_in": False}
        return JSONResponse({"detail": "Not authenticated"}, status_code=401)
    if quiet:
        return {"email": user["email"], "signed_in": True}
    return {"email": user["email"]}


# response_model=None: a bare 204 with no body.
@router.post("/logout", response_model=None)
async def logout(request: Request):
    """Clears the session. POST because it changes state."""
    request.session.clear()
    return Response(status_code=204)


def install(app: FastAPI, deps: AuthDeps) -> None:
    """Hand the router its deps and include it. Call once per app."""
    app.state.auth = deps
    app.include_router(router)
