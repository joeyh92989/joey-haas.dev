---
status: accepted
date: 2026-11-29
pr: [552, 553]
plan: docs/planning/2026-11-29-closet-today-feedback-funnel-design.md
---
# 0007. The funnel is stored per plan, from one shared rules table

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
Today's "how the pieces were picked" counts are computed once in `make_plan` from the same ordered `RULES` table that `eligible` and `slot_pool` read, and stored in the plan body. Cost: a plan stored earlier has no funnel until re-planned, and `footnote.fit` now means the sum of the final pools.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-29).
