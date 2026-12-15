"""Moves one backend module to a new dotted name and rewrites every reference.

    ./.venv/bin/python scripts/move_module.py comics_routes comics.routes
    ./.venv/bin/python scripts/move_module.py --dry-run comics_routes comics.routes

The spike behind epic #961 ran a throw-away codemod over one domain and found
two failures that passed silently: the purity guard went blind, and a string
rewrite turned `write("comics.json", ...)` into a different file name. This is
the checked-in version. It parses each file with `ast` and edits by node
position, so comments and layout survive; it never searches the text for names.

What it rewrites, in every `.py` under `--root` (default: `backend/`):

- `import old` -> `from pkg import mod as old` when `old` is used bare, so
  `monkeypatch.setattr(old, ...)` still lands on the real module;
  `import old as a`, `from old import x` and multi-line `from old import (...)`
  keep their shape.
- Strings, but only as the target of `patch(...)`, `patch.dict(...)`,
  `<x>.setattr(...)` / `<x>.delattr(...)`, `getLogger(...)` and any
  `logger=` keyword. Any other string (`"comics.json"`) is left alone.
- Guard-test names: the strings in `PURE_MODULES` and `TOP_LEVEL`, file-name
  literals in a list, tuple or set (`"comics_routes.py"` -> `"comics/routes.py"`),
  and the `strict = [...]` list of `pyproject.toml`'s pyright table.

It then runs `git mv` (a plain move outside git), creates any missing package
`__init__.py` with a docstring only, and runs `ruff check --fix --select I` and
`ruff format` on the touched files. `--dry-run` prints each rewrite and changes
nothing. A second run is a no-op: when the old file is gone and the new one is
there, it only re-checks references.

Not handled, reported as a warning to fix by hand: `import a.b` for a dotted
old name, `from a import b` where `a.b` is the old name, and a `from old import
x, submodule` that mixes a moved name with a submodule of the same package.
"""

from __future__ import annotations

import argparse
import ast
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

SKIP_DIRS = {".venv", "node_modules", "__pycache__"}
GUARD_NAMES = {"PURE_MODULES", "TOP_LEVEL"}
BACKEND = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Spec:
    old: str
    new: str
    root: Path

    @property
    def old_file(self) -> str:
        return self.old.replace(".", "/") + ".py"

    @property
    def new_file(self) -> str:
        return self.new.replace(".", "/") + ".py"


@dataclass
class Edit:
    start: int
    end: int
    text: str
    reason: str


@dataclass
class Result:
    edits: list[tuple[int, str, str]] = field(default_factory=list)  # line, old, new
    warnings: list[str] = field(default_factory=list)


def _offsets(data: bytes) -> list[int]:
    starts = [0]
    for line in data.splitlines(keepends=True):
        starts.append(starts[-1] + len(line))
    return starts


def _is_submodule(spec: Spec, name: str) -> bool:
    base = spec.root / spec.old.replace(".", "/")
    return (base / f"{name}.py").is_file() or (base / name / "__init__.py").is_file()


def retarget(spec: Spec, value: str) -> str | None:
    """The new dotted name for `value`, or None when it is not the old module."""
    if value == spec.old:
        rest = ""
    elif value.startswith(spec.old + "."):
        rest = value[len(spec.old) :]
    else:
        return None
    if value == spec.new or value.startswith(spec.new + "."):
        return None  # already moved (a rerun)
    if rest and _is_submodule(spec, rest[1:].split(".")[0]):
        return None  # a sibling that was never the old module
    return spec.new + rest


def _call_targets(call: ast.Call) -> list[ast.Constant]:
    """String arguments of `call` that name a module path."""
    func = call.func
    name = func.id if isinstance(func, ast.Name) else None
    attr = func.attr if isinstance(func, ast.Attribute) else None
    picked: list[ast.expr] = []
    if name == "patch" or attr == "patch":
        picked += call.args[:1]
        picked += [kw.value for kw in call.keywords if kw.arg == "target"]
    elif attr == "dict" and isinstance(func, ast.Attribute):
        owner = func.value
        owner_name = owner.id if isinstance(owner, ast.Name) else None
        if owner_name == "patch" or (
            isinstance(owner, ast.Attribute) and owner.attr == "patch"
        ):
            picked += call.args[:1]
    elif attr in {"setattr", "delattr"} or name == "getLogger" or attr == "getLogger":
        picked += call.args[:1]
    picked += [kw.value for kw in call.keywords if kw.arg == "logger"]
    return [
        node
        for node in picked
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    ]


def _str_edit(
    node: ast.Constant, new_value: str, segment: str, line_text: str
) -> Edit | None:
    match = re.fullmatch(r"([A-Za-z]*)(['\"])(.*)\2", segment, re.DOTALL)
    if not match or segment[len(match.group(1)) :].startswith(match.group(2) * 3):
        return None
    prefix, quote, body = match.groups()
    if body != node.value:
        return None  # escapes or implicit concatenation: not a plain literal
    return Edit(0, 0, f"{prefix}{quote}{new_value}{quote}", line_text)


class _Walker:
    def __init__(
        self, spec: Spec, source: bytes, tree: ast.Module, rel: str | None = None
    ) -> None:
        self.spec = spec
        self.rel = rel
        self.data = source
        self.tree = tree
        self.starts = _offsets(source)
        self.edits: dict[tuple[int, int], Edit] = {}
        self.warnings: list[str] = []
        self.bare_use = any(
            isinstance(n, ast.Name) and n.id == spec.old for n in ast.walk(tree)
        )

    def span(self, node: ast.expr | ast.stmt) -> tuple[int, int]:
        assert node.end_lineno is not None and node.end_col_offset is not None
        start = self.starts[node.lineno - 1] + node.col_offset
        end = self.starts[node.end_lineno - 1] + node.end_col_offset
        return start, end

    def add(self, start: int, end: int, text: str, line: int) -> None:
        old = self.data[start:end].decode()
        if old != text:
            self.edits[(start, end)] = Edit(start, end, text, f"{line}\0{old}")

    # -- imports ------------------------------------------------------------

    def visit_import(self, node: ast.Import) -> None:
        spec = self.spec
        hits = [a for a in node.names if a.name == spec.old]
        if not hits:
            return
        if "." in spec.old and not all(a.asname for a in hits):
            self.warnings.append(
                f"line {node.lineno}: `import {spec.old}` binds the top package; "
                "fix by hand"
            )
            return
        start, end = self.span(node)
        segment = self.data[start:end].decode()
        if len(node.names) == 1 and not node.names[0].asname:
            if self.bare_use and "." in spec.new:
                pkg, _, mod = spec.new.rpartition(".")
                text = f"from {pkg} import {mod} as {spec.old}"
            elif self.bare_use:
                text = f"import {spec.new} as {spec.old}"
            else:
                text = f"import {spec.new}"
            self.add(start, end, text, node.lineno)
            return
        head, sep, tail = segment.partition("import")
        pattern = re.compile(rf"(?<![\w.]){re.escape(spec.old)}(?![\w.])(\s+as\b)?")

        def swap(m: re.Match[str]) -> str:
            if m.group(1):
                return spec.new + m.group(1)
            return f"{spec.new} as {spec.old}"

        self.add(start, end, head + sep + pattern.sub(swap, tail), node.lineno)

    def visit_import_from(self, node: ast.ImportFrom) -> None:
        spec = self.spec
        module = node.module
        if node.level:
            self.check_relative(node)
            return
        if not module:
            return
        if "." in spec.old and module == spec.old.rpartition(".")[0]:
            if any(a.name == spec.old.rpartition(".")[2] for a in node.names):
                self.warnings.append(
                    f"line {node.lineno}: `from {module} import ...` names the moved "
                    "module; fix by hand"
                )
            return
        if module == spec.old:
            subs = [a.name for a in node.names if _is_submodule(spec, a.name)]
            if subs and len(subs) < len(node.names):
                self.warnings.append(
                    f"line {node.lineno}: mixes a moved name with submodule "
                    f"{subs}; fix by hand"
                )
            if subs:
                return
        new_module = retarget(spec, module)
        if new_module is None:
            return
        start, end = self.span(node)
        segment = self.data[start:end].decode()
        fixed = re.sub(
            rf"^(from\s+){re.escape(module)}(?=[\s\\])",
            lambda m: m.group(1) + new_module,
            segment,
            count=1,
        )
        self.add(start, end, fixed, node.lineno)

    def check_relative(self, node: ast.ImportFrom) -> None:
        """A relative import is never rewritten; warn when it matters."""
        spec = self.spec
        if self.rel == spec.old_file:
            self.warnings.append(
                f"line {node.lineno}: relative import inside the moved module; "
                "fix by hand"
            )
            return
        if self.rel is None:
            return
        package = self.rel.split("/")[:-1]
        keep = len(package) - (node.level - 1)
        if keep < 0:
            return
        base = ".".join(
            [*package[:keep], *(node.module.split(".") if node.module else [])]
        )
        names = [base] + [f"{base}.{a.name}" if base else a.name for a in node.names]
        for full in names:
            if full == spec.old or full.startswith(spec.old + "."):
                self.warnings.append(
                    f"line {node.lineno}: relative import reaches the moved module; "
                    "fix by hand"
                )
                return

    # -- strings and guard names --------------------------------------------

    def retarget_string(self, node: ast.Constant) -> None:
        assert isinstance(node.value, str)
        new_value = retarget(self.spec, node.value)
        if new_value is None:
            return
        start, end = self.span(node)
        segment = self.data[start:end].decode()
        edit = _str_edit(node, new_value, segment, "")
        if edit is None:
            self.warnings.append(f"line {node.lineno}: odd string literal; fix by hand")
            return
        self.add(start, end, edit.text, node.lineno)

    def visit_call(self, node: ast.Call) -> None:
        for target in _call_targets(node):
            self.retarget_string(target)

    def visit_guard_assign(self, node: ast.Assign | ast.AnnAssign) -> None:
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        if not any(isinstance(t, ast.Name) and t.id in GUARD_NAMES for t in targets):
            return
        if node.value is None:
            return
        for sub in ast.walk(node.value):
            if isinstance(sub, ast.Constant) and sub.value == self.spec.old:
                start, end = self.span(sub)
                segment = self.data[start:end].decode()
                edit = _str_edit(sub, self.spec.new, segment, "")
                if edit:
                    self.add(start, end, edit.text, sub.lineno)
                else:
                    self.warnings.append(
                        f"line {sub.lineno}: odd guard-list literal; fix by hand"
                    )

    def visit_path_list(self, node: ast.List | ast.Tuple | ast.Set) -> None:
        for elt in node.elts:
            if isinstance(elt, ast.Constant) and elt.value == self.spec.old_file:
                start, end = self.span(elt)
                segment = self.data[start:end].decode()
                edit = _str_edit(elt, self.spec.new_file, segment, "")
                if edit:
                    self.add(start, end, edit.text, elt.lineno)
                else:
                    self.warnings.append(
                        f"line {elt.lineno}: odd file-name literal; fix by hand"
                    )

    def run(self) -> None:
        for node in ast.walk(self.tree):
            if isinstance(node, ast.Import):
                self.visit_import(node)
            elif isinstance(node, ast.ImportFrom):
                self.visit_import_from(node)
            elif isinstance(node, ast.Call):
                self.visit_call(node)
            elif isinstance(node, (ast.Assign, ast.AnnAssign)):
                self.visit_guard_assign(node)
            elif isinstance(node, (ast.List, ast.Tuple, ast.Set)):
                self.visit_path_list(node)
        self.warn_left_alone()

    def warn_left_alone(self) -> None:
        """Strings that name the old module but were not rewritten."""
        for node in ast.walk(self.tree):
            if not (isinstance(node, ast.Constant) and isinstance(node.value, str)):
                continue
            if retarget(self.spec, node.value) is None:
                continue
            if self.span(node) in self.edits:
                continue
            self.warnings.append(
                f"line {node.lineno}: string reference left alone: {node.value!r}"
            )


def rewrite_source(
    spec: Spec, source: str, rel: str | None = None
) -> tuple[str, Result]:
    """The source with every reference to the old module retargeted.

    `rel` is the file's POSIX path from the root, used to resolve relative imports.
    """
    data = source.encode()
    tree = ast.parse(source)
    walker = _Walker(spec, data, tree, rel)
    walker.run()
    result = Result(warnings=walker.warnings)
    for edit in sorted(walker.edits.values(), key=lambda e: e.start, reverse=True):
        data = data[: edit.start] + edit.text.encode() + data[edit.end :]
    for edit in sorted(walker.edits.values(), key=lambda e: e.start):
        line, _, old = edit.reason.partition("\0")
        result.edits.append((int(line), old, edit.text))
    return data.decode(), result


_STRICT = re.compile(r"^strict\s*=\s*\[[^\]]*\]", re.MULTILINE)
_PYRIGHT = re.compile(r"^\[tool\.pyright\][^\n]*\n(?:(?!\[).*\n?)*", re.MULTILINE)


def rewrite_pyproject(spec: Spec, text: str) -> tuple[str, Result]:
    result = Result()
    needle = f'"{spec.old_file}"'

    def swap(match: re.Match[str]) -> str:
        block = match.group(0)
        if needle not in block:
            return block
        line = text[: match.start()].count("\n") + 1
        result.edits.append((line, needle, f'"{spec.new_file}"'))
        return block.replace(needle, f'"{spec.new_file}"')

    def in_pyright(section: re.Match[str]) -> str:
        offset = text[: section.start()].count("\n")
        body = _STRICT.sub(swap, section.group(0))
        result.edits[:] = [(n + offset, a, b) for n, a, b in result.edits]
        return body

    updated = _PYRIGHT.sub(in_pyright, text)
    for number, line in enumerate(updated.splitlines(), 1):
        if needle in line:
            result.warnings.append(
                f"line {number}: {needle} left alone (not in [tool.pyright] strict)"
            )
    return updated, result


def python_files(root: Path) -> list[Path]:
    found: list[Path] = []
    for here, dirs, files in os.walk(root):
        dirs[:] = sorted(
            d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")
        )
        found += [Path(here) / f for f in sorted(files) if f.endswith(".py")]
    return found


def find_ruff(root: Path) -> list[str] | None:
    for candidate in (
        root / ".venv" / "bin" / "ruff",
        Path(sys.executable).parent / "ruff",
    ):
        if candidate.is_file():
            return [str(candidate)]
    path = shutil.which("ruff")
    return [path] if path else None


def _git_mv(root: Path, old: Path, new: Path) -> None:
    new.parent.mkdir(parents=True, exist_ok=True)
    done = subprocess.run(
        ["git", "mv", str(old), str(new)], cwd=root, capture_output=True, text=True
    )
    if done.returncode != 0:
        print(
            f"git mv failed, plain move instead: {done.stderr.strip()}", file=sys.stderr
        )
        shutil.move(str(old), str(new))


def read_text(path: Path) -> str:
    with path.open(encoding="utf-8", newline="") as handle:
        return handle.read()


def write_text(path: Path, text: str) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        handle.write(text)


def _ensure_packages(root: Path, new_file: Path) -> list[Path]:
    made: list[Path] = []
    folder = new_file.parent
    while folder != root and root in folder.parents:
        init = folder / "__init__.py"
        if not init.exists():
            write_text(init, f'"""The {folder.name} package."""\n')
            made.append(init)
        folder = folder.parent
    return made


def _run_ruff(root: Path, files: list[Path]) -> None:
    ruff = find_ruff(root)
    if ruff is None:
        print(
            "warning: ruff not found; skipped import sort and format", file=sys.stderr
        )
        return
    targets = [str(f) for f in files if f.suffix == ".py" and f.exists()]
    if not targets:
        return
    for args in (["check", "--fix", "--select", "I", "--quiet"], ["format", "--quiet"]):
        done = subprocess.run(
            [*ruff, *args, *targets], cwd=root, capture_output=True, text=True
        )
        if done.returncode > 1:
            print(done.stderr, file=sys.stderr)


def move(spec: Spec, *, dry_run: bool = False, run_ruff: bool = True) -> int:
    root = spec.root
    old_path = root / spec.old_file
    new_path = root / spec.new_file
    if old_path.exists() and new_path.exists():
        raise SystemExit(f"error: both {spec.old_file} and {spec.new_file} exist")
    if not old_path.exists() and not new_path.exists():
        raise SystemExit(f"error: {spec.old_file} does not exist")

    # A parent package P of `new` becomes P/ (a package), which would shadow an
    # existing P.py, so that module has to move first.
    parts = spec.new.split(".")
    for i in range(1, len(parts)):
        parent = ".".join(parts[:i])
        if parent != spec.old and (root / (parent.replace(".", "/") + ".py")).is_file():
            raise SystemExit(
                f"error: {parent}.py would be shadowed by the package {parent}/; "
                f"move it first: move_module.py {parent} {parent}.<submodule>"
            )

    touched: list[Path] = []
    warnings: list[str] = []
    for path in [*python_files(root), root / "pyproject.toml"]:
        if not path.is_file():
            continue
        source = read_text(path)
        rel = path.relative_to(root).as_posix()
        if path.suffix == ".py":
            try:
                updated, result = rewrite_source(spec, source, rel)
            except SyntaxError as exc:
                warnings.append(f"{rel}: not parsed ({exc.msg})")
                continue
        else:
            updated, result = rewrite_pyproject(spec, source)
        warnings += [f"{rel}: {w}" for w in result.warnings]
        for line, old, new in result.edits:
            old_one = " ".join(old.split())
            print(f"{rel}:{line}: {old_one} -> {' '.join(new.split())}")
        if updated != source:
            touched.append(path)
            if not dry_run:
                write_text(path, updated)

    if dry_run:
        print(f"dry run: {len(touched)} files would change; no file written")
    else:
        if old_path.exists():
            _git_mv(root, old_path, new_path)
            touched = [new_path if p == old_path else p for p in touched]
            touched.append(new_path)
            touched += _ensure_packages(root, new_path)
        if run_ruff:
            _run_ruff(root, sorted(set(touched)))
        print(f"moved {spec.old_file} -> {spec.new_file}; {len(touched)} files touched")
    for warning in warnings:
        print(f"warning: {warning}", file=sys.stderr)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    parser.add_argument("old", help="dotted module name, e.g. comics_routes")
    parser.add_argument("new", help="dotted target name, e.g. comics.routes")
    parser.add_argument("--root", type=Path, default=BACKEND)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-ruff", action="store_true", help="skip isort and format")
    args = parser.parse_args(argv)
    spec = Spec(args.old, args.new, args.root.resolve())
    return move(spec, dry_run=args.dry_run, run_ruff=not args.no_ruff)


if __name__ == "__main__":
    raise SystemExit(main())
