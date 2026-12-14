---
status: accepted
date: 2026-12-04
pr: [724, 730, 732]
---
# 0011. Public route chunks are checked for admin class modules after every build

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
The public item page loaded `closetClasses`, `adminDataClasses` and `adminShelfClasses` two hops away, through `PlaythroughTable`'s edit rows, which a source grep missed. `check-entry-chunk.mjs` now follows the built chunk graph from each public route chunk; shared button looks moved to `ui/button-looks.js`, and a component used on both sides splits its admin parts into their own file.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-12-04).
- frontend/CLAUDE.md
