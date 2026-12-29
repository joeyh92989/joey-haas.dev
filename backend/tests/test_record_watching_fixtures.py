"""The Watching fixture recorder's requests and `--only` (no network: a fake
source answers, and the recording itself is owner-run)."""

import asyncio
import importlib.util
from pathlib import Path

import pytest

from sources.tmdb import discover_params

SCRIPT = Path(__file__).parents[1] / "scripts" / "record_watching_fixtures.py"
spec = importlib.util.spec_from_file_location("record_watching_fixtures", SCRIPT)
assert spec is not None and spec.loader is not None
recorder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recorder)

NEW_FILES = ["discover_movie_netflix.json", "discover_tv_apple_tv.json"]
ONLY_NEW = [arg for name in NEW_FILES for arg in ("--only", name)]


def _providers(*pairs):
    return {"results": [{"provider_id": i, "provider_name": n} for i, n in pairs]}


class FakeSource:
    """Stands in for TmdbSource: records each request, answers with a stub."""

    def __init__(self, _config=None, movie_netflix=True):
        self.calls = []
        self.movie_netflix = movie_netflix

    async def _get(self, path, params):
        self.calls.append((path, dict(params)))
        if path == "/watch/providers/movie":
            # A different id from the TV list's: the movie one must be used.
            return _providers(*([(80, "Netflix")] if self.movie_netflix else []))
        if path == "/watch/providers/tv":
            return _providers((8, "Netflix"), (350, "Apple TV"))
        return {"results": []}


@pytest.fixture
def out_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(recorder, "OUT_DIR", tmp_path / "out")
    (tmp_path / "out").mkdir()
    return tmp_path / "out"


def _discover_calls(source, kind):
    return [params for path, params in source.calls if path == f"/discover/{kind}"]


def test_both_discover_calls_send_the_adapters_query(out_dir):
    source = FakeSource()
    asyncio.run(recorder.record(source))
    assert _discover_calls(source, "movie") == [discover_params((80,), 1)]
    assert _discover_calls(source, "tv") == [
        discover_params((8,), 1),
        discover_params((350,), 1),
    ]
    assert (out_dir / "discover_movie_netflix.json").exists()
    assert (out_dir / "discover_tv_apple_tv.json").exists()


def test_only_writes_and_reports_the_matching_files(out_dir, capsys):
    (out_dir / "provider_list_tv_us.json").write_text("untouched")
    unmatched = asyncio.run(recorder.record(FakeSource(), only=NEW_FILES))
    assert unmatched == []
    assert sorted(p.name for p in out_dir.iterdir()) == [
        *NEW_FILES,
        "provider_list_tv_us.json",
    ]
    assert (out_dir / "provider_list_tv_us.json").read_text() == "untouched"
    printed = capsys.readouterr().out
    summaries = [line.split(":")[0] for line in printed.splitlines()]
    assert sorted(s for s in summaries if s.endswith(".json")) == NEW_FILES


def test_only_takes_a_pattern(out_dir):
    assert asyncio.run(recorder.record(FakeSource(), only=["discover_*"])) == []
    assert sorted(p.name for p in out_dir.iterdir()) == [
        "discover_movie_netflix.json",
        "discover_tv_apple_tv.json",
        "discover_tv_netflix.json",
    ]


@pytest.fixture
def fake_main(tmp_path, monkeypatch, out_dir):
    """main() with a fake token file and source."""
    token_file = tmp_path / "token.txt"
    token_file.write_text("TMDB_API_TOKEN=not-a-real-token\n")
    monkeypatch.setattr(recorder, "main_checkout_env", lambda: token_file)

    def run(argv, **source_options):
        monkeypatch.setattr(
            recorder, "TmdbSource", lambda _c: FakeSource(**source_options)
        )
        return recorder.main(argv)

    return run


def test_main_succeeds_when_every_pattern_wrote(fake_main):
    assert fake_main(ONLY_NEW) == 0


def test_main_fails_when_a_pattern_wrote_nothing(fake_main, out_dir, capsys):
    assert fake_main(ONLY_NEW, movie_netflix=False) == 1
    assert "discover_movie_netflix.json" in capsys.readouterr().err
    assert [p.name for p in out_dir.iterdir()] == ["discover_tv_apple_tv.json"]
