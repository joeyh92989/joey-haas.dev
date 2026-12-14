---
status: accepted
date: 2026-11-17
---
# 0004. `strict` is off; the deploy waits for that commit's CI instead

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
Epic #392 merged serially under `strict` (seven PRs, 80 minutes). Dropped `strict` (Joey's call) after shipping `wait-for-ci` (#419): Deploy API waits for `backend` and `frontend` on the pushed commit. Cost: about 5 minutes before each deploy, and a red `main` blocks deploys. A required aggregate check appears late, so a guard must wait for it (#418). Restore: `required_status_checks` `strict=true`.
Epic #392 · PRs #414 #416 #418 #419 · docs/planning/2026-11-16-deploy-gate-design.md

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-17).
