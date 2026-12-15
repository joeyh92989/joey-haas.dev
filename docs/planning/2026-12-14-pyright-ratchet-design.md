---
type: design
status: done
pr: 1157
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

Gate: final review (B-tier: 87 files) · `gemini-4-neon-high` · verdict **fix first**. Findings checked against the code; fixes in
bb910d62.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Important | `physical_routes` sheet-sync guard skipped the write, committed, then crashed in `run_out(None)` | accepted: a missing row raises inside the `try` (logged, rolled back); `run_out(run: CatalogueRun)` |
| 2 | Important | `ComicSeries.id` typed `int \| str` but holds a UUID; `public_comics` works around it | rejected for PR A: the root retype belongs to the `reportArgumentType` family PR C turns on, and widening the field alone does not clear it (tried by the Opus review). Tracked in PR C below |
| 3 | Important | `if e.chosen` truthiness weakened a test | accepted: `is not None` |
| 4 | Important | Stale `reportOperatorIssue` ignores below new narrowing | accepted: removed |
| 5 | Important | README / pyproject blame the wrong cause for the two off rules; a finding count remained | accepted: rewritten to the actual mismatches, count removed |
| 6 | Minor | `(__doc__ or "").splitlines()[0]` still crashes under `-OO` | accepted: `.partition("\n")[0]` in 8 scripts |
| 7 | Minor | `PublicNextCache` treats a `None` body as a miss | noted: every builder returns a model (task 3 review) |
| 8 | Minor | Pixel tests keep `reportIndexIssue` ignores | accepted: `isinstance` narrowing, 3 ignores retired |
| 9 | Minor | `_revisions_in_chain` typed `list[object]`; metron `_ranges` half-narrowed | accepted |

Opus whole-branch review (stands in for the separate /code-review pass): approve, 9 Minor; the `ComicSeries.id` type and
the repeated `or 0` on count scalars go to PR C. Ignores end at 23 `pyright: ignore` + 3 `type: ignore` (from 31 + 3).

## PR B (branch 1047-pyright-b)

`reportArgumentType` and `reportAttributeAccessIssue` back on: 361 findings (305 + 56; app 157, tests 185, scripts 19),
all fixed, `pyright` exit 0 over the whole backend. The plan is unchanged, so no plan gate ran.

- Root causes fixed once: `facets.Tagged` is read-only protocol properties (clears `PickerItem`, `facets_of`);
  `db.rowcount()` for `CursorResult.rowcount`; `ComicSeries`, `PullRow`, `PullWeek`, `PullList` generic over the
  series id (private pull list `str`, public `UUID`: the `ComicSeries.id` retype carried to PR C is done here);
  `sources.base.Searchable` protocol; `next_load.row_of()`; type-checker-only `Item` attribute declarations under
  `TYPE_CHECKING` in the class body (no column changed). Tests: typed fakes, `tests/no_database.py`.
- **Real bug found:** `public_comics.comic_weeks` read `.slug` off `ComicSeries`, so `GET /api/public/comics` returned 500
  for a followed series with a cover month and no store date. Filed as #1154, fixed test-first in its own PR #1155; PR B
  carries the identical one-line change (`by_id[s.id].slug`), which merges cleanly.
- `intake/reader.py` `reading_jpeg`: one new ignore. `Mapped[bytes | None]`, and a photo is claimed only with its JPEG
  (nulled only after the read, line 507), so a guard would add a branch the code does not have.
- Ignores (`pyright: ignore` + `type: ignore`, backend `*.py`): 45 on `main`, 44 after (2 retired in scripts, 1 added).
- Runtime-branching edits in app code are listed in the PR body. OpenAPI document byte-identical to base.

### PR B second opinion and review

Gate: final review (B-tier: 100+ code files; `public_comics.py` carries a public-route fix) · `gemini-4-neon-high` ·
conversation `63098d4f-a04a-4693-89f7-f2d90e79e6ff` · weekly quota 15% (row "15% to 39%": every B-tier) · verdict **fix first**.
Opus whole-branch review: approve, 11 Minor, no hidden runtime change found.

| # | Source | Severity | Finding | Disposition |
|---|---|---|---|---|
| 1 | Gemini | Important | `seed_editions` override in a comics test became a dead no-op | accepted: `set_editions` helper, the case runs with no editions again |
| 2 | Gemini | Important | `test_unset_is_off_and_the_default_is_off` only tested the helper's default | accepted: Config built without the field unless overridden |
| 3 | Gemini, Opus | Important | `comics_routes` skips `finish_run` silently on a missing row | accepted: `RuntimeError`, as in `physical_routes` |
| 4 | Gemini, Opus | Important | the `comic_weeks` fix ships in B without its test | accepted as a merge-order note: test is in #1155, the hunk is identical and merges cleanly; merge #1155 first |
| 5 | Gemini | Important | `TYPE_CHECKING` attributes on `Item` | noted: type-only, never executes, the attributes are set at runtime in `items.py`; building `ItemOut` without mutating ORM rows is a behaviour change, out of scope |
| 6 | Gemini, Opus | Minor | `reading_jpeg` ignore comment wrong or stale | accepted: comment rewritten to the real invariant; ignore kept (a guard would add a branch) |
| 7 | Gemini, Opus | Minor | `_ItemId` moved far below its first use | accepted |
| 8 | Gemini | Minor | `pairs[s.id][0].id` detour and doc contradiction | accepted: `s.id`; carry-over bullet struck |
| 9 | Gemini | Minor | `ValueError` on a missing `store_date` | noted: unreachable, listed in the PR body |
| 10 | Gemini, Opus | Minor | README finding count; script skips `db.rowcount` | accepted |
| 11 | Opus | Minor | 422 in `physical_routes` unreachable; private `_value` import; PEP 695 generic; duplicated test `Config` blocks; `_Noting` fakes; `monkeypatch` frozenness test | 422 commented, frozenness test plain `setattr`; the rest noted |

## PR C (branch 1047-pyright-c, from 1047-pyright-b)

`comics.py`, `closet.py`, `picker.py` added to `strict`: 299 findings (comics 142, closet 106, picker 51), all fixed, `pyright`
exit 0. Branched from PR B because B was not yet merged (green, #1156); merge B first. The plan is unchanged, so no plan gate.

- `comics.py`: `JsonDict`/`JsonValue` aliases replace bare `dict` annotations; `run_for_items` keyed by `uuid.UUID`;
  `_linked_range` helper and a loop in `snapshot_issues` replace expressions pyright could not type (same logic).
- `closet.py`: typed `default_factory`, `RuleApplies`/`RulePasses` aliases for `RULES`; `picker.py`: typed locals, named
  functions for the `next_diverse` lambdas, `PlayRecord` explicit re-export; `_overlap_reason` made public (`overlap_reason`)
  because `radar.py` imports it.
- `models.py` annotations only: `description: Mapped[list[Any]]`, `source_metadata: Mapped[dict[str, Any] | None]`
  (the `mapped_column(JSONB)` arguments are unchanged).
- PR A carry-over done: `db.scalar_count()` replaces `or 0` on every count scalar. `ComicSeries.id` retype was done in PR B.
- Ignores: 44 (unchanged from PR B; 45 on `main` before #1047 PR B).
- Full backend suite locally: 5402 passed, 13 skipped.
- Opus whole-branch review: approve, 4 Minor, all noted (first PEP 695 `type` alias in the backend locks in 3.12, which Render and CI already use; split `picker_items` import; docstring wording; `JsonValue` used once).
- Second opinion: not run (weekly budget 13%): the diff touches no auth, secrets, migration, infra, and changes no data a
  public route returns (types and count defaults only). Not owed.

## PR C carry-over

- `ComicSeries.id` retype and the `pairs[s.id][0].id` detour: done in PR B.
- A small helper for the `or 0` on count scalars (5 sites).
