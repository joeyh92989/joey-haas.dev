---
status: accepted
date: 2026-11-12
plan: docs/planning/2026-11-12-playwright-e2e-design.md
---
# 0001. Browser tests run on Playwright against the built site, and admin tests sign in through a local-only test route

## Context
Not recorded (migrated from learnings).

## Options
Not recorded (migrated from learnings).

## Decision
Chose `@playwright/test` over Vitest browser mode and an ad hoc script: it exercises the built, prerendered `dist`, and one setup serves CI (smoke + axe on every PR) and design reviews (`npm run shots`). Admin tests sign in through `POST /api/auth/test-login`, mounted only with `E2E_TEST_LOGIN=1` and refused at config load unless `FRONTEND_URL` is localhost, over minting Starlette's cookie in Node or mocking every `/api` call. The admin suite runs against its own `joeyhaas_e2e` database, locally and in CI (`e2e-admin`, #216).

## Gives up
Not recorded (migrated from learnings).

## Hard to undo
Not recorded (migrated from learnings).

## Sources
- Migrated from docs/learnings.md (entry dated 2026-11-12).
- docs/planning/2026-11-12-admin-e2e-design.md
