---
status: accepted
date: 2026-11-17
pr: 428
---
# 0003. The frontend audit gate covers shipped dependencies only, until picomatch is patched

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
A new picomatch ReDoS advisory (GHSA-fc5q-39xc-vjpf) lists every version as affected, and `npm audit fix` offered only a vitest downgrade. Chose `--omit=dev` in the CI step (Joey's call) over a one-advisory suppression. Cost: dev-tooling advisories no longer fail a PR. Revert to the full audit once a patched picomatch exists.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-17).
