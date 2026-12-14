---
type: design
status: active
issue: 1047
epic: 964
kind: feature / fix (types only, no behaviour change)
mode: auto
---

# Pyright ratchet: the disabled basic rules back on, three modules strict

## Problem

#997 (PR #1046) put pyright in CI with eight `basic` rules switched off and `strict` on `formats.py` only
(`backend/pyproject.toml` `[tool.pyright]`, `backend/README.md` → Type checking). Type errors in those classes
(an Optional used as a value, a column type passed where a plain value is expected) reach production unchecked.

## Measured (pyright 1.1.414, all rules on, strict on the four modules, `main` at 2d624558)

967 errors: `reportArgumentType` 332, `reportOptionalMemberAccess` 196, `reportOptionalSubscript` 57,
`reportOptionalOperand` 10, `reportAttributeAccessIssue` 53, `reportReturnType` 17, `reportCallIssue` 11,
and the strict-only family (`reportUnknown*` 258, `reportMissingTypeArgument` 30, three others) concentrated
in `comics.py` 134, `closet.py` 107, `picker.py` 64. `reportOptionalIterable` reports 0. 31 `# pyright: ignore`
(11 app files, 8 test, 1 script) and 3 `# type: ignore` exist. PR A's 291 split: app 61, tests 215, scripts 15.

## Scope

In: every finding above fixed without behaviour change, or a per-line `# pyright: ignore[rule]  # <reason>`
where the fix would change behaviour or fight SQLAlchemy's typing; each rule switched back on in
`pyproject.toml`; `comics.py`, `closet.py`, `picker.py` added to `strict`; `backend/README.md` and the config
comment updated.

Out: moving files into packages (#961); any behaviour change; frontend.

## Decisions (my call, auto)

- **One doc, three PRs:** (A) the Optional family + return + call (291), (B) attribute access + argument
  type (385), (C) strict on the three modules (~300). Each leaves CI green; #1047 closes with C. B and C are
  sections added to this doc when they start.
- **Runtime contract is frozen.** No change to a Pydantic field's type, optionality or default, a
  `response_model`, a route signature, or a `models.py` column's nullability (`Mapped[T | None]` stays; every
  model already uses `Mapped`). Never move a runtime-evaluated annotation under `if TYPE_CHECKING:`; pure modules
  keep DB imports out of runtime (`tests/test_physical_imports.py`).
- **Narrowing in app code is explicit.** `if x is None:` with the behaviour the code already has (return,
  404, skip), or a typed helper; **`assert x is not None` only in `tests/`**. No `cast()` to hide a None path.
- **A real None bug** found on the way gets a regression test and is named in the PR body as a behaviour fix.
- **Ignores never rise:** the repo total stays at or under 31 `pyright: ignore` + 3 `type: ignore`; touched
  lines with an existing ignore are re-checked (the ignore removed when the new rule's fix covers it).
- **Tests stay in scope** (215 of PR A's findings): `assert` narrowing there is idiomatic and cheap.
- **Shared root causes** noted for B/C: `facets.Tagged`'s mutable protocol attributes vs the frozen
  `PickerItem` (`picker_items.py`) belong to PR B/C, not A.
- **Config and README** state only the rules still off, never finding counts.

## Smoke check

None beyond CI: no route, title or output changes. Deploy smoke runs as usual.

## Plan (PR A, this branch)

Tasks run one at a time (overlapping files). Gate for every task, before its commit, from `backend/` with the venv:
`ruff format --check .`, `ruff check .`, `pyright` (exit 0 with the task's rules on),
`pytest tests/test_rest_response_models.py tests/test_physical_imports.py` plus the tests of every touched module,
`pytest tests/test_migrations.py` if `models.py` changed, and the OpenAPI document unchanged
(`python -c "import json,main;print(json.dumps(main.app.openapi(),sort_keys=True))"` diffed against the base).

1. `reportOptionalMemberAccess` (196: app 26, tests 155, scripts 15).
2. `reportOptionalSubscript` (57), `reportOptionalOperand` (10), `reportOptionalIterable` (0).
3. `reportReturnType` (17), `reportCallIssue` (11); `pyproject.toml` comment and `backend/README.md` → Type
   checking updated to the rules still off.

Accept for the PR: the six rules on and `pyright` exit 0; ignore totals not above 31 + 3; OpenAPI unchanged;
full backend suite green in CI; every runtime-branching edit in app code listed in the PR body;
`python3 scripts/docs-index.py check` exit 0.

Ship notes: no migration; backend deploy through the Deploy API workflow.

## Second opinion

Gate: plan · `gemini-4-neon-high` · conversation `e4ac6b39-aba2-4ed8-ac08-3d19040d555e` · verdict **fix first**.
Counts re-measured: 31 + 3 ignores (my earlier 0 was a failed grep), `models.py` 392 `Mapped[`, 0 `Column(`.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Critical | 31 + 3 ignores exist; "20 new per PR" could raise them | accepted: totals may not rise; touched ignores re-checked |
| 2 | Critical | `assert` in app code turns a fallback into a 500 | accepted: `assert` only in tests; explicit narrowing in app; None bugs get a regression test |
| 3 | Critical | Return/call fixes can change Pydantic/OpenAPI contracts or break runtime annotations and pure-module imports | accepted: runtime contract frozen; OpenAPI diff, response-model and physical-import tests per task |
| 4 | Important | Models already use `Mapped`; tightening nullability changes metadata | accepted: guidance removed; nullability frozen; `test_migrations.py` when `models.py` changes |
| 5 | Important | Eight rules, not seven; PR A is 291 | accepted |
| 6 | Important | INDEX.md not in the plan | accepted (also in the sdlc flow): `docs-index.py check` in acceptance |
| 7 | Important | App vs tests/scripts split; cross-PR shared causes | accepted: split recorded, tests stay in scope, `Tagged`/`PickerItem` assigned to B/C |
| 8 | Important | "No behaviour change" uncheckable; `ruff format --check` missing | accepted: concrete gate per task |
| 9 | Minor | Separate B/C docs churn the index | accepted: one doc, sections |
