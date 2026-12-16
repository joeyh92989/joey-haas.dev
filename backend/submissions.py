"""Public submissions: a visitor suggests a game (`POST /api/public/submissions`).

The site's first unauthenticated route that stores visitor-written text, so
the guards come first and nothing it stores is ever served back publicly:
rows are read only by the admin routes. The form fetches a signed token
(`GET /api/public/submissions/token`); its age proves the form was open for
a few seconds. Order of checks and answers:

1. A user agent that names itself automated: 202, nothing stored.
2. A body over MAX_BODY_BYTES: 413. Not JSON, a bad or unknown field, or a
   forged token: 422 "invalid". An expired or future token: 422 "stale".
3. A filled honeypot or a token under MIN_AGE: 202, nothing stored.
4. A request_id already stored: 202 (a retry or double-submit).
5. The per-IP and site-wide daily caps: 429.
6. INSERT ... ON CONFLICT (request_id) DO NOTHING: 202. A database error:
   503 "unavailable", with only the error type logged.

The IP is stored only as `cap_key(daily_salt(...))`, unlinkable after the UTC
day. Neither the IP nor any submitted text is logged.
"""

from __future__ import annotations

import json
import logging
import unicodedata
import uuid
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, FastAPI, Request, Response
from fastapi.responses import JSONResponse
from itsdangerous import BadSignature, TimestampSigner
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from analytics.domain import cap_key, client_ip, daily_salt, is_automated
from core.deps import get_session_factory, state_of
from daily_cap import DailyCap
from db import rowcount
from models import PublicSubmission, SubmissionKind
from request_body import read_capped

logger = logging.getLogger(__name__)

MAX_BODY_BYTES = 2048
# Accepted request ids kept in memory to answer a retry without a query.
RECENT_IDS = 1024
MIN_AGE = timedelta(seconds=3)
MAX_AGE = timedelta(hours=24)
DAILY_PER_IP = 5
DAILY_TOTAL = 50
MAX_TITLE = 120
MAX_BY_NAME = 60
MAX_MESSAGE = 500

TOKEN_VALUE = "submission-form"
# Distinct from the session cookie's salt, so one cannot stand in for the other.
TOKEN_SALT = "submission-form"
FIELDS = frozenset(
    {"kind", "title", "by_name", "message", "website", "token", "request_id"}
)

# Bidi overrides and isolates can reorder text on the admin screen. Other Cf
# characters stay: U+200D (ZWJ) joins emoji sequences.
BIDI_CONTROLS = frozenset(
    chr(code) for code in (*range(0x202A, 0x202F), *range(0x2066, 0x206A))
)

Clock = Callable[[], datetime]


def _utc_now() -> datetime:
    return datetime.now(UTC)


class TokenOut(BaseModel):
    """The guard token the form posts back."""

    token: str


class _Signer(TimestampSigner):
    """A TimestampSigner that reads the injected clock, so tests can freeze it."""

    def __init__(self, secret: str, now: Clock) -> None:
        super().__init__(secret, salt=TOKEN_SALT)
        self._now = now

    def get_timestamp(self) -> int:
        return int(self._now().timestamp())


def _text(
    value: object, limit: int, *, required: bool, multiline: bool = False
) -> str | bool | None:
    """The cleaned text, None for an optional empty field, or False if invalid."""
    if value is None and not required:
        return None
    if not isinstance(value, str):
        return False
    if multiline:
        value = value.replace("\r\n", "\n")
    value = value.strip()
    try:
        value.encode("utf-8")  # a lone surrogate would crash the insert
    except UnicodeEncodeError:
        return False
    for char in value:
        category = unicodedata.category(char)
        if category == "Cs" or char in BIDI_CONTROLS:
            return False
        if category == "Cc" and not (multiline and char == "\n"):
            return False
    if len(value) > limit:
        return False
    if not value:
        return False if required else None
    return value


def _invalid(detail: str = "invalid") -> JSONResponse:
    return JSONResponse({"detail": detail}, status_code=422)


@dataclass
class SubmissionsDeps:
    """What the submissions router needs beyond the session factory: the
    session secret (the token signer and the daily salt), the clock, and the
    per-app state: the daily cap, the signer and the recent request ids."""

    secret: str = field(repr=False)
    now: Clock = _utc_now
    cap: DailyCap = field(
        default_factory=lambda: DailyCap(limit=DAILY_PER_IP, total=DAILY_TOTAL)
    )
    # Request ids already stored, so a retry answers 202 with no query even
    # once its address is capped. Bounded; the table's unique index stays the
    # truth after a restart or an eviction.
    recent: OrderedDict[uuid.UUID, None] = field(default_factory=OrderedDict)
    signer: _Signer = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self.signer = _Signer(self.secret, self.now)

    def remember(self, request_id: uuid.UUID) -> None:
        self.recent[request_id] = None
        self.recent.move_to_end(request_id)
        while len(self.recent) > RECENT_IDS:
            self.recent.popitem(last=False)


router = APIRouter(prefix="/api/public/submissions", tags=["public"])


def get_deps(request: Request) -> SubmissionsDeps:
    return state_of(request, "submissions", "submissions.install(app, ...)")


def install(app: FastAPI, deps: SubmissionsDeps) -> None:
    """Hand the router its deps and include it. Call once per app, after
    `app.state.session_factory` is set. Unauthenticated: the gate is the
    guards in the module doc."""
    app.state.submissions = deps
    app.include_router(router)


@router.get("/token", response_model=TokenOut)
async def token(
    response: Response, deps: SubmissionsDeps = Depends(get_deps)
) -> TokenOut:
    response.headers["Cache-Control"] = "no-store"
    return TokenOut(token=deps.signer.sign(TOKEN_VALUE).decode())


@router.post("", status_code=202, response_model=None)
async def submit(
    request: Request, deps: SubmissionsDeps = Depends(get_deps)
) -> Response:
    accepted = JSONResponse({"ok": True}, status_code=202)
    user_agent = request.headers.get("user-agent", "")
    if is_automated(user_agent):
        return accepted
    raw = await read_capped(request, MAX_BODY_BYTES)
    if raw is None:
        return JSONResponse({"detail": "too large"}, status_code=413)
    try:
        data = json.loads(raw)
    except (ValueError, UnicodeDecodeError, RecursionError):
        return _invalid()
    if not isinstance(data, dict) or not FIELDS.issuperset(data):
        return _invalid()
    if data.get("kind") != SubmissionKind.GAME.value:
        return _invalid()
    title = _text(data.get("title"), MAX_TITLE, required=True)
    by_name = _text(data.get("by_name"), MAX_BY_NAME, required=False)
    message = _text(data.get("message"), MAX_MESSAGE, required=False, multiline=True)
    website = data.get("website")
    if title is False or by_name is False or message is False:
        return _invalid()
    if website is not None and not isinstance(website, str):
        return _invalid()
    try:
        request_id = uuid.UUID(str(data["request_id"]))
    except (KeyError, ValueError):
        return _invalid()
    token_value = data.get("token")
    if not isinstance(token_value, str):
        return _invalid()
    try:
        value, issued = deps.signer.unsign(token_value, return_timestamp=True)
    except BadSignature:
        return _invalid()
    if value != TOKEN_VALUE.encode():
        return _invalid()
    current = deps.now()
    age = current - issued
    if age < timedelta(0) or age > MAX_AGE:
        return _invalid("stale")
    if website or age < MIN_AGE:
        return accepted

    day = current.astimezone(UTC).date()
    salt = daily_salt(deps.secret, day)
    ip = client_ip(request.headers, request.client.host if request.client else None)
    ip_hash = cap_key(salt, ip)
    if request_id in deps.recent:
        return accepted
    # Turned away in memory: a flood past the cap costs no connection.
    if deps.cap.exhausted(ip_hash, day):
        return JSONResponse({"detail": "limit"}, status_code=429)
    factory = get_session_factory(request)
    taken = False
    try:
        async with factory() as session:
            known = await session.scalar(
                select(PublicSubmission.id).where(
                    PublicSubmission.request_id == request_id
                )
            )
            if known is not None:
                deps.remember(request_id)
                return accepted
            if not deps.cap.allow(ip_hash, day):
                return JSONResponse({"detail": "limit"}, status_code=429)
            taken = True
            # DO NOTHING covers the race the SELECT cannot: two concurrent
            # POSTs with one request_id both pass it, and one insert loses.
            stored = await session.execute(
                insert(PublicSubmission)
                .values(
                    kind=SubmissionKind.GAME,
                    title=title,
                    by_name=by_name,
                    message=message,
                    ip_hash=ip_hash,
                    request_id=request_id,
                )
                .on_conflict_do_nothing(index_elements=["request_id"])
            )
            await session.commit()
            if rowcount(stored) == 0:
                # The duplicate lost the race: the winner holds the slot.
                deps.cap.refund(ip_hash, day)
            deps.remember(request_id)
    except Exception as error:
        # The type only: the row's text and the IP stay out of the log.
        logger.warning("submission not stored: %s", type(error).__name__)
        if taken:
            deps.cap.refund(ip_hash, day)  # a database outage is not the caller's
        return JSONResponse({"detail": "unavailable"}, status_code=503)
    return accepted
