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
        'print(comics.X, X, routes)\nwrite("comics.json", {})\n'
    )
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    argv = ["comics", "comics.domain", "--root", str(root), "--no-ruff"]
    assert move_module.main(argv) == 0
    text = (root / "use.py").read_text()
    assert "from comics.domain import X\n" in text
    assert "from comics import routes\n" in text
    assert "from comics import domain as comics\n" in text
    # Only a patch(...)/setattr/logger target is rewritten, so a file name
    # stays. (A `patch("comics.json")` string would be rewritten: it is a real
    # patch target form.)
    assert 'write("comics.json", {})\n' in text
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


def test_a_parent_package_that_is_still_a_module_blocks_the_move(tmp_path):
    root = build(tmp_path)
    (root / "comics.py").write_text("X = 1\n")
    with pytest.raises(SystemExit) as stop:
        run(root)
    assert "comics.py would be shadowed" in str(stop.value)
    assert "move_module.py comics comics.<submodule>" in str(stop.value)
    assert (root / "comics_routes.py").exists()  # nothing happened


def test_moving_the_parent_itself_is_allowed(tmp_path):
    root = build(tmp_path)
    (root / "comics.py").write_text("X = 1\n")
    code = move_module.main(
        ["comics", "comics.domain", "--root", str(root), "--no-ruff"]
    )
    assert code == 0
    assert (root / "comics" / "domain.py").is_file()


SPEC = move_module.Spec("old_mod", "pkg.new_mod", Path("."))


def rewrite(source: str, rel: str | None = None, spec=SPEC):
    return move_module.rewrite_source(spec, textwrap.dedent(source), rel)


def test_patch_dict_delattr_and_target_keyword_are_rewritten():
    out, _ = rewrite(
        """\
        patch.dict("old_mod.TABLE", {})
        monkeypatch.delattr("old_mod.X")
        patch(target="old_mod.Y")
        """
    )
    assert 'patch.dict("pkg.new_mod.TABLE", {})' in out
    assert 'monkeypatch.delattr("pkg.new_mod.X")' in out
    assert 'patch(target="pkg.new_mod.Y")' in out


def test_a_multi_name_import_keeps_the_other_names():
    out, _ = rewrite("import os, old_mod\nold_mod.x\n")
    assert out.startswith("import os, pkg.new_mod as old_mod\n")
    out, _ = rewrite("import os, old_mod as om\n")
    assert out.startswith("import os, pkg.new_mod as om\n")


def test_a_non_ascii_line_does_not_shift_the_edit():
    out, _ = rewrite('x = "caf\u00e9 \u2603"; patch("old_mod.a")\n')
    assert out == 'x = "caf\u00e9 \u2603"; patch("pkg.new_mod.a")\n'


def test_strings_outside_the_known_calls_warn_and_stay():
    out, result = rewrite(
        """\
        importlib.import_module("old_mod")
        __import__("old_mod.sub")
        patch.multiple("old_mod", X=1)
        patch("old_mod.ok")
        """
    )
    assert 'import_module("old_mod")' in out
    assert 'patch.multiple("old_mod", X=1)' in out
    assert 'patch("pkg.new_mod.ok")' in out
    left = [w for w in result.warnings if "string reference left alone" in w]
    assert len(left) == 3


def test_relative_imports_that_reach_the_module_warn():
    _, result = rewrite("from . import old_mod\nfrom .old_mod import x\n", "main.py")
    assert len(result.warnings) == 2
    _, result = rewrite("from . import other\n", "main.py")
    assert result.warnings == []
    _, result = rewrite("from .sibling import x\n", "old_mod.py")
    assert any("relative import inside the moved module" in w for w in result.warnings)


def test_a_dotted_bare_import_alongside_an_aliased_one_warns():
    spec = move_module.Spec("a.b", "c.d", Path("."))
    _, result = rewrite("import a.b as x, a.b\n", spec=spec)
    assert any("fix by hand" in w for w in result.warnings)


def test_an_odd_guard_or_file_name_literal_warns():
    # `\x5f` is an underscore: the value matches, the source text does not.
    _, result = rewrite('TOP_LEVEL = {"old\\x5fmod"}\n')
    assert any("odd guard-list literal" in w for w in result.warnings)
    _, result = rewrite('FILES = ["old\\x5fmod.py"]\n')
    assert any("odd file-name literal" in w for w in result.warnings)


def test_pyproject_warns_about_other_quoted_file_names_and_stays_anchored():
    text = textwrap.dedent(
        """\
        [tool.other]
        strict = ["old_mod.py"]

        [tool.pyright]
        strict = ["a.py", "old_mod.py"]

        [tool.later]
        files = ["old_mod.py"]
        """
    )
    out, result = move_module.rewrite_pyproject(SPEC, text)
    assert 'strict = ["a.py", "pkg/new_mod.py"]' in out
    assert 'strict = ["old_mod.py"]' in out.split("[tool.pyright]")[0]
    assert 'files = ["old_mod.py"]' in out
    assert len(result.warnings) == 2
    assert result.edits[0][0] == 5


def test_files_keep_utf8_and_crlf_line_endings(tmp_path):
    root = build(tmp_path)
    (root / "tests" / "test_u.py").write_bytes(
        'import comics_routes\r\nNAME = "caf\u00e9"\r\n'.encode()
        + b"comics_routes.x\r\n"
    )
    run(root)
    data = (root / "tests" / "test_u.py").read_bytes()
    assert data.startswith(b"from comics import routes as comics_routes\r\n")
    assert "caf\u00e9".encode() in data
