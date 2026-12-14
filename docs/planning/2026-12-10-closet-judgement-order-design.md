---
type: design
status: done
pr: 803
kind: feature
mode: auto
---

# Closet picker S15: a model order for judgement calls (#559)

Story of #539. Parent plan: `docs/planning/2026-11-20-closet-picker-week-design.md`. Inputs: the S12
outcome (`docs/planning/2026-12-03-closet-week-call-spike-design.md`, "Outcome (2026-12-03)") and the
#559 comment of 2026-12-03 (lite last, ahead of rule picks).

## Problem

`backend/llm.py` has two orders: `TEXT_ORDER` (lite first) and `VISION_ORDER` (full Flash first), with one
thinking level per model (`THINKING_LEVELS`, MINIMAL for 3.6 and 3.5). The week call (S16, #560) needs a full
model at LOW thinking, must reach lite only after every full model failed, must never reach Claude Haiku, and
needs its own time budget: one call up to `TIMEOUT` (120 s) plus one retry, not a share of the 150 s chain
(`TOTAL_BUDGET_SECONDS`, split by `SHARE_SPREAD`). S12 measured Flash LOW at 13.6 to 110 s, so a 50 s share
would cut most answers off.

## Scope

In: a third order and its walk settings in `llm.py`, a provider factory for it, tests. Out: the week call
itself and its nightly step (#560), Today's orders (unchanged), paid fallback.

## Solution

```mermaid
flowchart LR
  W[week call #560] --> J[build_judgement_provider]
  J --> G[GeminiProvider order=JUDGEMENT]
  G --> F1[3.6 Flash LOW] --> F2[3.5 Flash LOW] --> F3[3.8 Flash LOW] --> F4[3.7 Flash LOW] --> L1[3.5 lite] --> L2[3.1 lite] --> X[ModelUnavailable: caller keeps the work queued]
```

- `JUDGEMENT_ORDER`: the four full Flash models in `VISION_ORDER`'s order (3.6, 3.5, 3.8, 3.7), then 3.5-lite,
  3.1-lite. 3.6 heads it because S12 measured it; 3.7/3.8 stay late because `llm.py` records them as the most
  contended.
- Thinking level per order: the judgement order runs every full model at LOW (S12: HIGH cost 69-117 s for no
  measured gain); lites keep their own level. `THINKING_LEVELS` stays the default for the other two orders, so
  Today and intake are unchanged.
- Time budget: the judgement walk gets `JUDGEMENT_BUDGET_SECONDS = 2 * TIMEOUT + RETRY_DELAY_SECONDS` and no
  share split: the model being tried may use up to `TIMEOUT` per request. A timeout moves straight down the
  order with no retry; only an overload status (503 and kin) gets one same-model retry. Why: S12's Flash LOW
  answers ran up to 110 s, so a 120 s timeout means a hang, and retrying it would leave the rest of the order
  no budget. It is not capped at `TOTAL_BUDGET_SECONDS`. Fast failures
  (429 per-day, 503, 404) move down the order at once, so a later model can still answer inside the budget.
- No Haiku: a factory `build_judgement_provider()` returns a bare `GeminiProvider` with the judgement order,
  never wrapped in `ChainedProvider`, whatever `LLM_PAID_FALLBACK` says.
- When nothing answers, `ModelUnavailable` is raised as today. The caller (#560) leaves the work queued.
- Which model answered is returned to the caller (via the existing trace's `answered_by`, or the walk's return),
  because #560 records it on the plan.

## Decisions and tradeoffs (my calls, auto mode)

- **Request reserve, by order of steps, not by a counter.** Intake's reserve (`intake/budget.py`,
  `RESERVE = 12`) is a sum over all models and cannot protect one model; making the walk read `llm_usage` per
  model would add a DB read to every chain call. The nightly runs at 00:17 UTC, before the Pacific quota
  reset, and the daytime closet calls lead with lite. So the week call's 1-3 requests are reserved by running
  the week step **first** in `nightly.yml`, before closet-tag, closet-plan and intake spend 3.6. That step is
  #560's, so this AC moves to #560 (commented there). The judgement order also falls through 3.5, 3.8 and 3.7
  before any lite, so an exhausted 3.6 is not the end of the week.
- **Order instead of a pinned model.** The probe pinned one model; production walks the order so one model's
  outage or quota does not drop the week to rule picks.
- **Overload retry on the model being tried, not just the last.** The existing walk only retries the last model
  with `final`. An overload status (503 and kin) is worth one retry on the same model; a timeout is not: at 120 s
  it is a hang (S12's Flash LOW answers ran up to 110 s), and retrying would starve the models behind it, so the
  walk moves down.

## Open questions

None blocking. If the next free-tier day shows 3.6 exhausted on planning nights, swap the head (one tuple).

## Smoke check

None: no route, title or public field changes. No deploy effect until #560 calls it.

## Plan

1. **Order, levels and budget in `llm.py`** — files: `backend/llm.py`, `backend/tests/test_llm.py`.
   AC:
   - `JUDGEMENT_ORDER` as above; every model in it is in `GEMINI_MODELS` (existing all-orders test extended).
   - The judgement walk sends `thinkingConfig` LOW for each full model and the lite models' own level
     (`_BodyClient` test).
   - A failing full model moves down; lite is reached only after the last full model failed; no Haiku call
     even with `LLM_PAID_FALLBACK` and a key set.
   - A model that times out moves the walk straight down (no retry); a 503 gets one retry on the same model, then
     the walk moves on; the overall budget is
     `JUDGEMENT_BUDGET_SECONDS`, not `TOTAL_BUDGET_SECONDS` (`_patch_clock` test).
   - Every model failing raises `ModelUnavailable`; the answering model is available to the caller.
   - `TEXT_ORDER` / `VISION_ORDER` calls are byte-for-byte unchanged (existing tests still pass untouched).
2. **Docs** — the module docstring/comment block on orders in `llm.py`, and `backend/CLAUDE.md` where it
   describes the model orders, gain the third order and the reserve-by-step rule.

Ship notes: no migration, no env change, no changelog entry (nothing visible until #560 ships the week).
