---
status: accepted
date: 2026-11-29
pr: [562, 563]
plan: docs/planning/2026-11-30-closet-week-page-edit-design.md
---
# 0009. A read-only page gets its own GET; a redo re-queues in place

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
`POST /api/closet/week/plan` plans and stores, so the Week page reads `GET /api/closet/week?day=`, which commits nothing and labels a stale plan. A `mode: "redo"` keeps a valid plan on screen and sets its queue row to `waiting`, rather than showing rule picks while the model is out of quota. Cost: every writer of the row must agree what `waiting` means, and a page must say "waiting" over a model plan.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-29).
