---
type: design
status: done
kind: feature / fix
mode: auto
---

# Closet profile seed: style words and the weekly pattern

Story #554 of epic #539 (plan: `2026-11-20-closet-picker-week-design.md`).

## Problem

`style_words` and `dislikes` are empty and `weekly_occasions` is the default
(office Monday to Friday), so a Friday was planned as an office day. The week is
office Tuesday to Thursday, WFH Monday and Friday, weekends open.

## Scope

The profile's `style_words` and `weekly_occasions` only. No schema change, no
change to the planners.

## Solution

`backend/scripts/seed_closet_profile.py`, a dry-run-by-default CLI (`--apply`
writes). It sets:

- `style_words`: `casual`, `smart casual`, `put together` (casual, on the nicer side).
- `weekly_occasions`, Monday first: `wfh`, `office`, `office`, `office`, `wfh`,
  `weekend`, `weekend` (`wfh` is the key in `OCCASIONS`).

A field is written only while it is empty or, for the week, still `DEFAULT_WEEK`.
Anything else is reported as "kept". `dislikes` is never read or written. A
missing profile row is created. It prints before and after per field and no
connection details.

## Decisions

- `DEFAULT_WEEK` stays the neutral default (office Monday to Friday, weekend):
  it is what any profile that has not been edited gets, and the seed is one
  person's data, not a product default.
- The ranking prompt already includes the style words (`closet_rank.build_prompt`,
  "Style: ..."); `test_the_prompt_carries_the_day_the_profile_and_the_numbers`
  asserts it, so no new test there.
- Idempotent by comparing to the default, not by a flag: a second run finds the
  seeded values, which are neither empty nor the default, and keeps them.

## Smoke check

None.

## Plan

1. Script and tests (`tests/test_seed_closet_profile.py`).
2. README entry in `backend/scripts/README.md`.

## Ship notes

No migration. Production data is Joey's to run: dry run, then `--apply`
(commands in `backend/scripts/README.md`). The issue stays `needs-joey` until he has.
