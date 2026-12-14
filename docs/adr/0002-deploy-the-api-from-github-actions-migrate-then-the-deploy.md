---
status: accepted
date: 2026-11-14
pr: 253
plan: docs/planning/2026-11-14-ephemeral-ci-migrations-design.md
---
# 0002. Deploy the API from GitHub Actions: migrate, then the deploy hook

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
Chose `deploy.yml` (alembic upgrade on Neon, then Render's hook at the merged SHA, then `/api/version` and smoke) over a migration in `buildCommand` (every rebuild, no gate) and over `preDeployCommand` and previews (paid-only). A failed migration stops before any new code is live; it gives up Render's auto-deploy of the API.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-14).
