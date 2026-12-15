import logging
from dataclasses import FrozenInstanceError

import httpx2
import pytest

import config as config_module
from config import (
    Config,
    ConfigError,
    allowed_origins,
    configure_logging,
    load_config,
)
from physical_sources.registry import fetch_properties

COMPLETE = {
    "GOOGLE_CLIENT_ID": "client-id",
    "GOOGLE_CLIENT_SECRET": "client-secret",
    "SESSION_SECRET": "session-secret",
    "ADMIN_EMAIL": "admin@example.com",
    "FRONTEND_URL": "https://joey-haas.dev",
    "DATABASE_URL": "postgresql://u:p@host-pooler.neon.tech/neondb",
    "DATABASE_URL_DIRECT": "postgresql://u:p@host.neon.tech/neondb",
}


def test_loads_complete_environment():
    config = load_config(COMPLETE)
    assert isinstance(config, Config)
    assert config.admin_email == "admin@example.com"
    assert config.admin_google_sub is None


def test_admin_google_sub_is_optional_but_read_when_present():
    config = load_config({**COMPLETE, "ADMIN_GOOGLE_SUB": "1234567890"})
    assert config.admin_google_sub == "1234567890"


@pytest.mark.parametrize("missing", sorted(COMPLETE))
def test_missing_required_variable_raises(missing):
    env = {key: value for key, value in COMPLETE.items() if key != missing}
    with pytest.raises(ConfigError) as excinfo:
        load_config(env)
    assert missing in str(excinfo.value)


def test_blank_value_counts_as_missing():
    # A variable set to an empty string in a dashboard is a common mistake and
    # must fail as loudly as one that is absent entirely.
    with pytest.raises(ConfigError):
        load_config({**COMPLETE, "SESSION_SECRET": "   "})


def test_trailing_slash_is_stripped_from_frontend_url():
    # Redirects concatenate this with "/admin"; a trailing slash would produce
    # a double slash in the Location header.
    config = load_config({**COMPLETE, "FRONTEND_URL": "https://joey-haas.dev/"})
    assert config.frontend_url == "https://joey-haas.dev"


def test_config_is_frozen():
    config = load_config(COMPLETE)
    field = "admin_email"  # a variable name: pyright and B010 reject a literal
    with pytest.raises(FrozenInstanceError):
        setattr(config, field, "someone@else.com")


def test_production_origins_exclude_localhost():
    # A standing credentialed CORS grant to the Vite dev port in production
    # would be live the moment the session cookie stopped being SameSite=Lax.
    config = load_config(COMPLETE)
    assert allowed_origins(config) == ["https://joey-haas.dev"]


def test_local_frontend_also_allows_the_vite_dev_origin():
    config = load_config({**COMPLETE, "FRONTEND_URL": "http://localhost:5173"})
    assert allowed_origins(config) == ["http://localhost:5173"]


def test_local_frontend_on_another_port_allows_both():
    config = load_config({**COMPLETE, "FRONTEND_URL": "http://localhost:4173"})
    assert allowed_origins(config) == ["http://localhost:4173", "http://localhost:5173"]


def test_a_host_that_only_starts_with_localhost_gets_no_dev_origin():
    # A prefix match granted the dev origin to these (#957).
    for url in ("http://localhost.example.com", "http://localhost@evil.example"):
        config = load_config({**COMPLETE, "FRONTEND_URL": url})
        assert allowed_origins(config) == [url]


def test_the_production_shaped_frontend_url_loads_with_one_origin():
    config = load_config({**COMPLETE, "FRONTEND_URL": "https://joey-haas.dev"})
    assert allowed_origins(config) == ["https://joey-haas.dev"]


def test_database_urls_are_read():
    config = load_config(COMPLETE)
    assert config.database_url == "postgresql://u:p@host-pooler.neon.tech/neondb"
    assert config.database_url_direct == "postgresql://u:p@host.neon.tech/neondb"


def test_source_and_llm_keys_are_optional():
    # A deploy of the film feature must not be blocked by a board-game
    # registration. Absent source keys mean a smaller feature set, not a
    # refusal to boot -- which is why none of them are in _REQUIRED.
    config = load_config(COMPLETE)
    assert config.tmdb_api_token is None
    assert config.igdb_client_id is None
    assert config.comicvine_api_key is None
    assert config.gemini_api_key is None
    assert config.anthropic_api_key is None


def test_llm_provider_defaults_to_gemini_when_unset_or_blank():
    assert load_config(COMPLETE).llm_provider == "gemini"
    assert load_config({**COMPLETE, "LLM_PROVIDER": "   "}).llm_provider == "gemini"


def test_source_keys_are_read_and_stripped_when_present():
    config = load_config({**COMPLETE, "TMDB_API_TOKEN": "  token  "})
    assert config.tmdb_api_token == "token"


def test_the_sheets_key_is_optional_and_read_when_present():
    # A missing key disables the registry refresh, never the service.
    assert load_config(COMPLETE).google_sheets_api_key is None
    assert (
        load_config({**COMPLETE, "GOOGLE_SHEETS_API_KEY": "  "}).google_sheets_api_key
        is None
    )
    loaded = load_config({**COMPLETE, "GOOGLE_SHEETS_API_KEY": " sheets-key "})
    assert loaded.google_sheets_api_key == "sheets-key"


def test_required_variables_are_unchanged():
    # The catalogue added a credential; it must not have joined the set the
    # service refuses to boot without.
    assert config_module._REQUIRED == (
        "GOOGLE_CLIENT_ID",
        "GOOGLE_CLIENT_SECRET",
        "SESSION_SECRET",
        "ADMIN_EMAIL",
        "FRONTEND_URL",
        "DATABASE_URL",
        "DATABASE_URL_DIRECT",
    )


@pytest.mark.asyncio
async def test_no_key_reaches_the_logs_through_the_http_client(caplog):
    # httpx2 logs each request URL at INFO; the Sheets key is a query
    # parameter. Verified live: at INFO the key appeared in the log line.
    configure_logging()
    caplog.set_level(logging.INFO)
    transport = httpx2.MockTransport(lambda request: httpx2.Response(200, json={}))
    async with httpx2.AsyncClient(transport=transport) as client:
        await fetch_properties(client, "SECRET-SHEETS-KEY")
    assert "SECRET-SHEETS-KEY" not in caplog.text


def test_job_token_is_optional():
    assert load_config(COMPLETE).job_token is None


def test_job_token_is_read_and_blank_means_unset():
    assert load_config({**COMPLETE, "JOB_TOKEN": " s3cret "}).job_token == "s3cret"
    assert load_config({**COMPLETE, "JOB_TOKEN": "   "}).job_token is None


@pytest.mark.parametrize(
    ("value", "on"),
    [
        (None, False),
        ("", False),
        ("false", False),
        ("1", False),
        ("yes", False),
        ("true", True),
        ("TRUE", True),
        (" true ", True),
    ],
)
def test_the_paid_fallback_is_on_only_for_an_explicit_true(value, on):
    # The site is meant to cost nothing: anything short of "true" keeps
    # Claude Haiku out of the chain, whatever keys are set.
    env = {**COMPLETE, "ANTHROPIC_API_KEY": "a"}
    if value is not None:
        env["LLM_PAID_FALLBACK"] = value
    assert load_config(env).llm_paid_fallback is on


def test_docs_are_off_in_production():
    assert load_config(COMPLETE).docs_enabled is False


def test_docs_are_on_for_a_local_frontend():
    env = {**COMPLETE, "FRONTEND_URL": "http://localhost:5173"}
    assert load_config(env).docs_enabled is True


def test_docs_flag_turns_them_on_explicitly():
    assert load_config({**COMPLETE, "ENABLE_DOCS": "1"}).docs_enabled is True
    assert load_config({**COMPLETE, "ENABLE_DOCS": "true"}).docs_enabled is False
