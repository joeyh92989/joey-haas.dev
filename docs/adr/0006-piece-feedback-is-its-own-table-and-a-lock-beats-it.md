---
status: accepted
date: 2026-11-24
pr: 657
plan: docs/planning/2026-11-24-closet-piece-feedback-design.md
---
# 0006. Piece feedback is its own table, and a lock beats it

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
A turn-down is a `garment_feedback` row (kind, optional occasion, optional day), not columns on `garments` or a one-piece `outfits` row: it holds every scope and gives the Closet page its history. A lock keeps the piece, being the newer and more explicit choice; feedback never edits a tag.

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-24).
