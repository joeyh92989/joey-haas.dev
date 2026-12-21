---
type: plan
status: done
pr: 1237
issue: 1236
epic: 933
kind: feature
mode: auto
---

# Watching: a linked intake disc inherits its title's visibility (#1236, epic #933)

Follow-up to #1065 ([plan](2026-12-17-link-discs-intake-design.md)) and #1153 (link never widens).
Joey's decision, 2026-12-17: an already-public diary film must stay public when its disc is added.

Gemini plan gate skipped: weekly quota exhausted; owed.

## Spec

### Problem

`commit_items` creates intake and bulk discs private by default. `watch_log.link_new_items` then links
each disc to its title, and (like `link`) sets `title.is_public = title.is_public and item.is_public`.
A public title linked to a new private disc therefore turns private.

### Behaviour

- In `link_new_items`, a title that already existed (not created by this call), is public, and has no
  disc yet: a new disc that is private takes the title's visibility (`item.is_public = True`) before
  the link. The title stays public.
- A private title stays private; a title created by this call is private; a new disc created public
  against a private title behaves as before (title stays private).
- The disc never ends up more public than a public title: it equals the title's visibility.
- `watch_log.link` (manual match, admin) is unchanged: never widens (#1153).
- The in-memory item change is flushed before `link`, because `link` reloads the item's committed state.
- Same rule on the single-add and bulk paths (both go through `link_new_items`).

### Out of scope

Manual link; existing discs; a public new disc against a private title (unchanged).

### Migration

None.

## Plan

1. Tests first (`backend/tests/test_watch_link_intake.py`): public title + intake add, bulk (including
   several films, one public one private, in one bulk) -> title public and disc public; private title ->
   both private; new title -> private; manual `link` of a private item to a public title still makes the
   title private (regression guard); title with rating and finished watch still reconciles.
2. `watch_log.link_new_items`: apply the inheritance in the per-item loop, flush, then link. Update its
   docstring, replace the "deliberate, per #1153" privacy line in the #1065 plan and the intake commit
   README.
3. Gates: targeted pytest (test_watch_link_intake, test_bulk_link_cost, test_items_bulk,
   test_intake_commit, test_watch_log), ruff check and format, pyright; the statement count in
   test_bulk_link_cost must not grow.

## Second opinion

Gate: final review (catch-up 2026-12-21, PR #1237 merged as d1200708). Model: gemini-4-neon-high. Conversation: 9751f53f-5c74-4fd3-8ff6-03baa39c9a83 (batched: PRs #1228, #1237, #1254). Verdict: fix first. No denied actions. Findings checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Making the disc public publishes the physical item on `/api/public/items`, `/stats`, `/next` and the item page, not just the diary fields | Critical (Gemini) | rejected: this is Joey's decision of 2026-12-17 (#1236, "the disc takes the title's visibility"); the existing model already hides a public title whose linked disc is private (`public/watched.py` `_VISIBLE`, #1153), so a public film needs a public disc. Consequence kept visible here: an inherited disc appears on the public shelf |
| 2 | An explicit `is_public: false` on `/bulk` is overridden silently; the want-list case widens it | Important | accepted in part: the want-list case is bug #1277; the override is the decision above, noted |
| 3 | No test reads a public route after inheritance | Important (Gemini); Minor (verified) | noted |
| 4 | A flush per inherited title raises the statement count (ceiling moved to 9) against the plan's gate | Important (Gemini); Minor (verified, admin bulk only) | noted |
| 5 | Linking does not call `on_visibility_change`, so the public cache and summary cache lag up to about 6 minutes | Minor | noted |
| 6 | No test for sitting commit or a second private disc | Minor | noted |

Bugs filed: #1277 (finding 2, want-list part).
