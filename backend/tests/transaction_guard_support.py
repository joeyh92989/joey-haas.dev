"""The global #645 guard: no app session holds a transaction open while a
stubbed HTTP or model call runs.

No app session may be in a transaction while an outbound HTTP or model call
runs (Neon pins a connection per open transaction). The per-route probes in
test_no_transaction_across_slow_calls*.py prove one route each; this guard
makes the rule global, so a route added tomorrow that forgets
db.release_transaction fails whichever test exercises it.

Seams, chosen by what the suite's fakes actually reach:
  * httpx2.AsyncClient.send: every real or MockTransport client, pooled or
    throwaway, passes through it (not the in-process ASGI client a test uses
    to call the app).
  * any coroutine function named complete_json: the model providers and the
    ~40 fake providers that replace them wholesale (httpx is never reached
    there). Found with sys.monitoring, so no fake needs editing.
  * check_no_open_transaction(call): for fakes that replace some other whole
    layer (a source client, a store) and want to take part.
Only sessions created by app code count: one whose creation stack has no frame
in backend/ outside tests/ belongs to the test and is ignored. And only against
a call made in the same asyncio task: concurrent requests hold their own
sessions, and one request's model call says nothing about another's (a refused
429 request is still open while its siblings call out). Opt out of a unit test
with @pytest.mark.allow_open_transaction.

Covered: httpx2 `send`, any `async def complete_json`, and fakes that call
`check_no_open_transaction`. NOT covered: a fake that replaces the source or
client layer without calling the helper (closet_routes, comics_routes, items,
intake/isbn_route, link_import, intake/routes, seed_import release sites); those
stay covered only by the per-test Recorder probes. Also missed: an AsyncMock or
sync `def` stand-in, and a model call under another name.

Import it as `tests.transaction_guard_support` everywhere (one module object);
the autouse fixture and the marker live in conftest.py. The patches are
installed once, on first import.
"""

import sys
import warnings
import weakref
from contextvars import ContextVar
from pathlib import Path

import httpx2
from sqlalchemy.ext.asyncio import AsyncSession

_BACKEND = Path(__file__).resolve().parents[1]
_TESTS = _BACKEND / "tests"
_MODEL_CALLS = frozenset({"complete_json"})


def _is_app_file(filename: str) -> bool:
    path = Path(filename)
    return (
        path.is_relative_to(_BACKEND)
        and not path.is_relative_to(_TESTS)
        and ".venv" not in path.parts
    )


def _app_creation_site() -> str | None:
    """`file:line` of the innermost app frame creating a session, else None."""
    frame = sys._getframe(2)
    while frame is not None:
        if _is_app_file(frame.f_code.co_filename):
            return f"{frame.f_code.co_filename}:{frame.f_lineno}"
        frame = frame.f_back
    return None


# The app sessions visible to the running task: an immutable tuple, extended
# on each session creation. A child task (gather, TaskGroup) copies its
# parent's context, so it sees the parent's sessions; a sibling does not.
_sessions: ContextVar[tuple[tuple[weakref.ref, str], ...]] = ContextVar(
    "transaction_guard_sessions", default=()
)


class TransactionGuard:
    def __init__(self, enabled: bool) -> None:
        self.enabled = enabled
        self.violations: list[str] = []

    def track(self, session: AsyncSession, site: str) -> None:
        _sessions.set((*_sessions.get(), (weakref.ref(session), site)))

    def check(self, call: str) -> None:
        if not self.enabled:
            return
        for ref, site in _sessions.get():
            session = ref()
            if session is not None and session.in_transaction():
                message = (
                    f"{call} ran while an app session had a transaction open "
                    f"(session created at {site}). Call "
                    "db.release_transaction(session) before the slow call (#645), "
                    "or mark a unit test @pytest.mark.allow_open_transaction."
                )
                self.violations.append(message)
                raise AssertionError(message)


_current: TransactionGuard | None = None


def set_current(guard: TransactionGuard | None) -> None:
    global _current
    _current = guard
    _sessions.set(())


def check_no_open_transaction(call: str) -> None:
    """Fails if an app session is in a transaction; for fakes that replace a
    whole layer the automatic seams never reach."""
    if _current is not None:
        _current.check(call)


_original_session_init = AsyncSession.__init__
_original_send = httpx2.AsyncClient.send


def _tracking_init(self, *args, **kwargs):
    _original_session_init(self, *args, **kwargs)
    if _current is not None and _current.enabled:
        site = _app_creation_site()
        if site is not None:
            _current.track(self, site)


async def _guarded_send(self, request, *args, **kwargs):
    # A test's own client driving the app in-process is the caller, not an
    # outbound call.
    if not isinstance(self._transport_for_url(request.url), httpx2.ASGITransport):
        check_no_open_transaction(
            f"httpx2.AsyncClient.send {request.method} {request.url}"
        )
    return await _original_send(self, request, *args, **kwargs)


def _on_python_start(code, _offset):
    if code.co_name in _MODEL_CALLS and code.co_flags & 0x80:  # CO_COROUTINE
        check_no_open_transaction(f"{code.co_qualname} ({code.co_filename})")
        return None
    monitoring = sys.monitoring
    return monitoring.DISABLE if monitoring is not None else None


_TOOL_ID = 3


def _install_guard() -> None:
    if getattr(AsyncSession.__init__, "_transaction_guard", False):
        return  # imported under a second module name: already installed
    _tracking_init._transaction_guard = True  # type: ignore[attr-defined]
    AsyncSession.__init__ = _tracking_init  # type: ignore[method-assign]
    httpx2.AsyncClient.send = _guarded_send  # type: ignore[method-assign]
    monitoring = sys.monitoring
    if monitoring.get_tool(_TOOL_ID) is not None:
        warnings.warn(
            f"sys.monitoring tool id {_TOOL_ID} is taken; the #645 guard does "
            "not cover complete_json fakes",
            stacklevel=2,
        )
        return
    monitoring.use_tool_id(_TOOL_ID, "transaction-guard")
    monitoring.register_callback(_TOOL_ID, monitoring.events.PY_START, _on_python_start)
    monitoring.set_events(_TOOL_ID, monitoring.events.PY_START)


_install_guard()
