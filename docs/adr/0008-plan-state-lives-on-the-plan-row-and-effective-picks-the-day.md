---
status: accepted
date: 2026-11-29
pr: 660
plan: docs/planning/2026-11-29-closet-week-engine-design.md
---
# 0008. Plan state lives on the plan row, and effective() picks the day's row

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
Week plans add `state` (projected, pinned, worn) to `outfit_plans` plus a `closet_day_overrides` table, rather than a `week_plans` table or a re-keyed `outfit_plans` (destructive). Cost: `effective()` is the only way any code picks the day's row.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-29).
