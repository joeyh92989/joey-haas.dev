---
status: accepted
date: 2026-11-30
pr: 564
plan: docs/planning/2026-11-30-closet-whatif-design.md
---
# 0010. A what-if is the picker with a given weather read and no store

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
What-if calls `make_plan(use_model=False, read=…)` with a typed `WeatherRead` and writes nothing, so it cannot disagree with Today's picker. Cost: a `make_plan` keyword only one route uses, and the week's planned days are not counted as projected wears.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-30).
