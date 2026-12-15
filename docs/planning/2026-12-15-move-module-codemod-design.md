---
type: design
status: done
pr: 1159
issue: 1099
epic: 961
kind: feature
mode: auto
---

# Backend arch: move-module codemod and guard hardening (#1099)

Epic #961, story 1 of 22. Source: `2026-12-14-backend-packaging-spike-findings.md` (Recommendation 3, story 1).

## Goal

Make module moves safe before the first one: a checked-in `ast`-based codemod, and three guards that today
stay green while covering less after a move.

## Design

1. **`backend/scripts/move_module.py`** (README in `backend/scripts/README.md`). `move_module.py OLD NEW` (dotted
   module names, e.g. `comics_routes comics.routes`). It moves the file with `git mv`, creates the target
   package's `__init__.py` (docstring only) if missing, then rewrites every `.py` under `backend/` (excluding
   `.venv`, `node_modules`):
   - `Import` / `ImportFrom` nodes: `import old` -> `from pkg import mod as old` when the old name is used
     bare (so `monkeypatch.setattr(old, ...)` still hits the real module); `from old import x` ->
     `from new import x`; `import old as a`; `from old import (multi-line)`. Edits are positional (node
     line/col spans) so comments and trailing `# comment` are kept.
   - string targets **only** inside `patch(...)`, `patch.object`-free `monkeypatch.setattr("old.x", ...)`,
     `monkeypatch.setattr(old, ...)` string forms, `logger=` keyword arguments and `getLogger(...)` names,
     including multi-line calls. Any other string (e.g. `"comics.json"`) is left alone.
   - guard-test paths and names: the `PURE_MODULES` / `TOP_LEVEL` names in `tests/test_physical_imports.py`,
     file-name literals such as `"comics_routes.py"` in clock-guard lists, and pyright's `strict` list in
     `pyproject.toml`.
   - then `ruff check --fix --select I` and `ruff format` on the touched files.
   `--dry-run` prints the rewrites without touching anything.
2. **Purity guard** (`tests/test_physical_imports.py`): a module name that resolves to a package `__init__` or to
   no file fails with a clear message (a new test over the same name list, using one shared resolver function).
3. **Item-slug insert guard** (`tests/test_item_slugs.py`): scan the app's packages instead of `BACKEND/*.py`
   (excluded: `.venv`, `tests`, `migrations`, `scripts`, `node_modules`), compare POSIX paths relative to
   `backend/`, and name the allowed bulk-insert file in one constant. The scanner is a function taking the root,
   so a test can point it at an empty package and see it fail.
4. **Facade test** (`tests/test_models_facade.py`): `models.Base.metadata` holds every table the migrations
   expect (an explicit table-name set) and the `PublicRevision` DDL listeners are registered.

## Tests (TDD)

- `tests/test_move_module.py`: each rewrite kind; multi-line `patch(`; `import x  # comment`; the
  `"comics.json"` false positive; idempotent second run.
- Each hardened guard has a test that points it at an empty temp package and asserts it fails.

## Not in scope

Any real module move (story 8 onwards). No change to the app's runtime code.

## Second opinion

Plan gate: not run (weekly budget 12%, no ADR). Final review: not run (weekly budget 12%; test and tooling only,
not high-risk).

Opus whole-branch review: approve with fixes. Accepted and fixed: shadowing preflight (`comics.py` vs a new
`comics/` package), the `write("comics.json")` case under `old=comics`, warnings for unrewritten string
references, relative imports and odd literals, UTF-8/newline handling, pyright-table anchoring, the
`is_file()` purity check, and more unit tests. Noted: the real metadata holds 42 tables (the spike said 37).
