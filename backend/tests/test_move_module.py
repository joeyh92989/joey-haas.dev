"""The move-module codemod (#1099), run on a tiny fake backend in `tmp_path`.

Never touches the real repo: every test builds its own tree.
"""

import shutil
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

import move_module

FILES = {
    "pyproject.toml": """\
        [tool.ruff]
        line-length = 88

        [tool.pyright]
        strict = ["formats.py", "comics_routes.py", "closet.py"]
        """,
    "comics_routes.py": """\
        import logging

        logger = logging.getLogger("comics_routes")
        ROUTE = 1
        """,
    "main.py": """\
        import comics_routes  # the router
        from comics_routes import ROUTE
        from comics_routes import (
            ROUTE as r,
        )
        import comics_routes as cr
        import os

        print(comics_routes.ROUTE, ROUTE, r, cr, os)
        """,
    "scripts/export.py": """\
        import json


        def write(name, data):
            return name


        write("comics.json", {})
        write("comics_routes.json", {})
        """,
    "tests/test_one.py": """\
        from unittest.mock import patch

        import comics_routes


        def test_it(monkeypatch, caplog):
            monkeypatch.setattr(comics_routes, "ROUTE", 2)
            monkeypatch.setattr("comics_routes.ROUTE", 3)
            with patch(
                "comics_routes.ROUTE",
                4,
            ):
                pass
            with patch("comics_routes.ROUTE", 5), patch("other.thing"):
                pass
            caplog.at_level(10, logger="comics_routes")
            assert "comics_routes.ROUTE" == "comics_routes.ROUTE"
        """,
    "tests/test_clock.py": """\
        CLOCK_FILES = [
            "items.py",
            "comics_routes.py",
        ]
        OTHER = "comics_routes.py"
        """,
    "tests/test_physical_imports.py": """\
        PURE_MODULES = sorted({"matching", "comics_routes"})
        TOP_LEVEL = {"matching", "comics_routes"}
        UNRELATED = {"comics_routes"}
        """,
}


def build(tmp_path: Path) -> Path:
    root = tmp_path / "backend"
    for name, body in FILES.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(textwrap.dedent(body))
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    subprocess.run(["git", "add", "-A"], cwd=root, check=True)
    return root


def run(root: Path, *extra: str) -> int:
    return move_module.main(
        ["comics_routes", "comics.routes", "--root", str(root), "--no-ruff", *extra]
    )


def read(root: Path, name: str) -> str:
    return (root / name).read_text()


def test_the_file_moves_and_the_package_gets_a_docstring_only_init(tmp_path):
    root = build(tmp_path)
    assert run(root) == 0
    assert not (root / "comics_routes.py").exists()
    assert (root / "comics" / "routes.py").is_file()
    init = read(root, "comics/__init__.py")
    assert init.startswith('"""') and init.strip().endswith('"""')
    assert init.count('"""') == 2


def test_bare_import_becomes_from_import_and_keeps_its_comment(tmp_path):
    root = build(tmp_path)
    run(root)
    main = read(root, "main.py")
    assert "from comics import routes as comics_routes  # the router\n" in main
    assert "import comics_routes  #" not in main


def test_from_imports_alias_imports_and_multiline_imports(tmp_path):
    root = build(tmp_path)
    run(root)
    main = read(root, "main.py")
    assert "from comics.routes import ROUTE\n" in main
    assert "from comics.routes import (\n    ROUTE as r,\n)\n" in main
    assert "import comics.routes as cr\n" in main
    assert "import os\n" in main


def test_string_targets_inside_patch_setattr_and_logger_calls(tmp_path):
    root = build(tmp_path)
    run(root)
    text = read(root, "tests/test_one.py")
    assert 'monkeypatch.setattr("comics.routes.ROUTE", 3)' in text
    assert 'logger="comics.routes"' in text
    assert 'patch("comics.routes.ROUTE", 5), patch("other.thing")' in text
    assert "from comics import routes as comics_routes" in text
    assert "monkeypatch.setattr(comics_routes, " in text


def test_a_multi_line_patch_call_is_rewritten(tmp_path):
    root = build(tmp_path)
    run(root)
    text = read(root, "tests/test_one.py")
    assert 'with patch(\n        "comics.routes.ROUTE",\n        4,\n    ):' in text


def test_a_string_outside_those_calls_is_left_alone(tmp_path):
    root = build(tmp_path)
    run(root)
    text = read(root, "tests/test_one.py")
    assert '"comics_routes.ROUTE" == "comics_routes.ROUTE"' in text
    script = read(root, "scripts/export.py")
    assert 'write("comics.json", {})' in script
    assert 'write("comics_routes.json", {})' in script


def test_getlogger_name_in_the_moved_module_is_rewritten(tmp_path):
    root = build(tmp_path)
    run(root)
    assert 'logging.getLogger("comics.routes")' in read(root, "comics/routes.py")


def test_guard_lists_and_file_name_literals(tmp_path):
    root = build(tmp_path)
    run(root)
    clock = read(root, "tests/test_clock.py")
    assert '    "comics/routes.py",\n' in clock
    assert 'OTHER = "comics_routes.py"' in clock
    pure = read(root, "tests/test_physical_imports.py")
    assert 'PURE_MODULES = sorted({"matching", "comics.routes"})' in pure
    assert 'TOP_LEVEL = {"matching", "comics.routes"}' in pure
    assert 'UNRELATED = {"comics_routes"}' in pure


def test_pyright_strict_list_is_rewritten(tmp_path):
    root = build(tmp_path)
    run(root)
    text = read(root, "pyproject.toml")
    assert 'strict = ["formats.py", "comics/routes.py", "closet.py"]' in text


def test_a_second_run_changes_nothing(tmp_path):
    root = build(tmp_path)
    run(root)
    before = {
        p: p.read_text()
        for p in root.rglob("*")
        if p.is_file() and ".git" not in p.parts
    }
    assert run(root) == 0
    after = {p: p.read_text() for p in before}
    assert after == before


def test_dry_run_prints_and_changes_nothing(tmp_path, capsys):
    root = build(tmp_path)
    before = {
        p: p.read_text()
        for p in root.rglob("*")
        if p.is_file() and ".git" not in p.parts
    }
    assert run(root, "--dry-run") == 0
    out = capsys.readouterr().out
    assert "main.py" in out and "comics.routes" in out
    assert (root / "comics_routes.py").exists()
    assert not (root / "comics").exists()
    assert {p: p.read_text() for p in before} == before


def test_a_missing_source_module_is_an_error(tmp_path):
    root = build(tmp_path)
    with pytest.raises(SystemExit):
        move_module.main(["nope", "x.y", "--root", str(root), "--no-ruff"])


def test_moving_a_module_into_its_own_namespace(tmp_path):
    """comics.py -> comics/domain.py: `from comics import x` follows, a
    submodule import and a rerun do not get rewritten again."""
    root = tmp_path / "backend"
    (root / "comics").mkdir(parents=True)
    (root / "comics.py").write_text("X = 1\n")
    (root / "comics" / "routes.py").write_text("Y = 1\n")
    (root / "use.py").write_text(
        "from comics import X\nfrom comics import routes\nimport comics\n"
        "print(comics.X, X, routes)\n"
    )
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    argv = ["comics", "comics.domain", "--root", str(root), "--no-ruff"]
    assert move_module.main(argv) == 0
    text = (root / "use.py").read_text()
    assert "from comics.domain import X\n" in text
    assert "from comics import routes\n" in text
    assert "from comics import domain as comics\n" in text
    assert move_module.main(argv) == 0
    assert (root / "use.py").read_text() == text


@pytest.mark.skipif(
    move_module.find_ruff(Path.cwd()) is None and shutil.which("ruff") is None,
    reason="no ruff",
)
def test_ruff_sorts_the_imports_of_touched_files(tmp_path):
    root = build(tmp_path)
    code = move_module.main(["comics_routes", "comics.routes", "--root", str(root)])
    assert code == 0
    text = read(root, "tests/test_one.py")
    # `from comics import ...` sorts after the stdlib block, formatted by ruff.
    assert text.index("from unittest.mock import patch") < text.index(
        "from comics import routes as comics_routes"
    )
