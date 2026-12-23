"""The physical catalogue's parsers load without FastAPI or SQLAlchemy.

Each module is imported in a fresh interpreter, because this suite's own
process has both loaded long before any test runs. New modules are covered
as they appear; only the database layer is exempt.
"""

import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parent.parent
PACKAGE = BACKEND / "physical_sources"
# The database layer, and the two ingests, which drive the IGDB adapter.
IMPURE = {"catalogue", "resolve", "sync", "platform_policy", "switch1_ingest"}
FORBIDDEN = ("fastapi", "sqlalchemy", "models", "db")

PURE_MODULES = sorted(
    path.stem
    for path in PACKAGE.glob("*.py")
    if path.stem != "__init__" and path.stem not in IMPURE
) + sorted(
    {
        "shelf.matching",
        "shelf.picker",
        "radar",
        "discover",
        "next_list",
        "comics.domain",
        "weather",
        "closet.domain",
        "closet.trip",
        "closet.forecast_replay",
        "closet.rank",
        "closet.opinion",
        "closet.colors",
        "closet.sandbox",
        "comics.contents",
    }
)
TOP_LEVEL = {
    "shelf.matching",
    "shelf.picker",
    "radar",
    "discover",
    "next_list",
    "comics.domain",
    "weather",
    "closet.domain",
    "closet.trip",
    "closet.forecast_replay",
    "closet.rank",
    "closet.opinion",
    "closet.colors",
    "closet.sandbox",
    "comics.contents",
}


def module_name(module: str) -> str:
    return module if module in TOP_LEVEL else f"physical_sources.{module}"


def resolve_module_file(name: str, root: Path = BACKEND) -> Path:
    """The `.py` file a dotted name imports, or an AssertionError.

    A name that has become a package (`comics/__init__.py`) imports fine and
    loads nothing, so the import check below would pass while checking nothing
    (the E2 spike hit exactly that). A name with no file fails the same way.
    """
    target = root / name.replace(".", "/")
    if (target / "__init__.py").is_file():
        raise AssertionError(
            f"{name} is a package: point this list at the module inside it"
        )
    file = target.with_suffix(".py")
    if not file.is_file():
        raise AssertionError(f"{name} resolves to no file under {root}")
    return file


def test_the_base_modules_exist():
    assert {"base", "limits"} <= set(PURE_MODULES)


@pytest.mark.parametrize("module", PURE_MODULES)
def test_every_listed_name_is_a_module_file(module):
    resolve_module_file(module_name(module))


def test_the_resolver_fails_on_a_package_and_on_a_missing_module(tmp_path):
    (tmp_path / "empty").mkdir()
    (tmp_path / "empty" / "__init__.py").write_text('"""Empty."""\n')
    (tmp_path / "real.py").write_text("X = 1\n")
    assert resolve_module_file("real", tmp_path) == tmp_path / "real.py"
    with pytest.raises(AssertionError, match="is a package"):
        resolve_module_file("empty", tmp_path)
    with pytest.raises(AssertionError, match="no file"):
        resolve_module_file("gone", tmp_path)
    with pytest.raises(AssertionError, match="no file"):
        resolve_module_file("empty.gone", tmp_path)


@pytest.mark.parametrize("module", PURE_MODULES)
def test_module_imports_nothing_from_the_web_or_database_layers(module):
    name = module_name(module)
    check = (
        f"import sys, {name}; "
        f"loaded = [m for m in {FORBIDDEN!r} "
        "if m in sys.modules or any(k.startswith(m + '.') for k in sys.modules)]; "
        "print(','.join(loaded))"
    )
    result = subprocess.run(
        [sys.executable, "-c", check],
        cwd=BACKEND,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "", f"{name} loads {result.stdout.strip()}"
