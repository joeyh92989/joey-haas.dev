---
type: design
status: done
pr: 1189
issue: 1153
epic: 933
kind: fix (privacy leak on a public route)
mode: auto
---

# Watching: a private film stays private when its item goes

## Problem

`watch_titles.is_public` defaulted to true; `items.is_public` defaults to false.
`_VISIBLE` (`backend/public_watched.py`) hides a title linked to a private item only
while the link exists. Deleting the item (`ON DELETE SET NULL`) or retyping it
(`watch_log.unlink_item`) cleared `item_id`, the title then matched
`item_id IS NULL`, and its finished watches appeared on `/api/public/watched`
although the owner kept the disc private. Production has 0 `watch_titles` rows
(checked 2026-12-15, issue comment), so nothing was exposed.

## Decisions (Joey, in chat)

1. A title whose link to a **private** item breaks becomes private.
2. Linking a title to an item copies the item's privacy onto the title.
3. New titles are private by default.
4. The admin chip shows Private for a title hidden by its private item; the toggle
   stays disabled while its save is pending.

## Design

### Delete path: a mapper `before_delete` hook on `Item`

The DB-level `SET NULL` bypasses ORM hooks, so the title is made private *before* the
DELETE statement, in the same transaction, by an `Item` `before_delete` mapper event
(`backend/models.py`, next to `WatchTitle`): `UPDATE watch_titles SET is_public = false
WHERE item_id = :id` when the item being deleted is private. Every ORM delete of an item
goes through it, so there is no per-route call to forget: `DELETE /api/items/{id}`,
`/bulk-delete`, `redo_match` (`shelf/items_routes.py`), the comics route
(`comics/routes.py`), and anything added later.

Why not change `_VISIBLE` so `item_id IS NULL` is hidden: a film that is not on the shelf
is unlinked from the start and must be able to be public. The visibility rule cannot tell
"never linked" from "link broken", so the data has to carry the answer. Why not a DB
trigger: it is a migration; this fix needs none.

What the hook cannot see: a Core `DELETE FROM items` or a manual SQL delete. A test
fails if app code issues a Core delete of `Item` (same guard as the Core-insert slug test),
so a new bypass shows up in CI. Items have no parent/child item FK, so no cascade reaches
an item without its own ORM delete.

### Retype / unlink

`watch_log.unlink_item` sets `title.is_public = False` when the item is not public, as it
clears the link.

### Link

`watch_log.link` never widens: `title.is_public = title.is_public and item.is_public`.
A private item makes the title private; a public item leaves the owner's choice on the
title alone (a title already private is not published by a link). This is "copies the
item's privacy" without the one direction that could leak.

### New title default: app level, no migration

`WatchTitle.is_public` mapper `default=True` becomes `default=False`. The column's
`server_default` stays `true`: changing it is a migration, and nothing inserts a title
without the ORM default. Existing rows are untouched (0 in prod). `LogIn.is_public` comment
and the log form follow: the form shows Private for a title with no log.

### Admin

`TitleOut` and `TitleVisibilityOut` gain `hidden_by_item: bool`, true when the title
links to an item that is not public. The Public/Private chip reads
`is_public && !hidden_by_item`. The toggle's pending state is a set of in-flight title ids,
so a second toggle cannot re-enable the first's button.

## Tests

Delete (single, bulk, redo_match) of a private item, retype, link to private item, new
title default, public item untouched, admin chip, pending toggle; each also asserts the
film is absent from `/api/public/watched`. Each guard is mutation-checked (removed, a test
fails, restored).

## Gemini #1150 findings 2-9

Each checked against the code on this branch (conversation 9380fa36-3aee-4cc5-abfc-7d8bda2d2622 was the catch-up review).

| # | Gemini | Verified | Disposition |
|---|---|---|---|
| 2 | Public cache serves a hidden film up to 6 min | True: `/api/public/watched` sits behind the 60s + SWR 300 public Cache-Control (documented in `public_watched.py`) | Not fixed: a header policy change for every public route family, a separate decision; the admin message already warns of the delay. Follow-up |
| 3 | Admin chip ignores the private item | True | Fixed here (`hidden_by_item`, chip, message) |
| 4 | No smoke / job-token check for `/api/watch/*` | True: neither mentions the watch router | Not fixed: auth coverage, outside this bug. Follow-up |
| 5 | Single `pendingTitle` re-enables button A | True | Fixed here (Set of pending ids, test asserts btn A stays disabled) |
| 6 | `set_visibility` locks the item; `ownConflicts` missing | True as read; effect is a rare spurious 409 and a wrong 409 message | Not fixed: Minor in practice, separate cleanup. Follow-up |
| 7 | Older / seen-before films cannot be toggled; form opens Public | Form half true and made worse by the new default | Fixed the form (new film opens Private). The 25-entry reach limit is a feature gap, follow-up |
| 8 | Smoke and test denylists weak | True | Minor, not fixed |
| 9 | Minor cleanups | True (JSDoc id type) | JSDoc fixed; rest Minor, not fixed |


## Review and second opinion

**Opus whole-branch review** (leaks): no Critical. Two Important, fixed: a PATCH that retypes and privatises in one request (`unlink_item(private=...)`), and the log form's unknown-film state. Minors fixed: row locks on delete/bulk-delete, wider Core-delete guard, hook-attached test, hook docstring. Opus re-review of the fixes: no Critical or Important; two minors left (PATCH of `is_public` alone takes no item lock; a film with an unloaded log row now logged as shown).

### Second opinion

Gate: final review (B-tier, high-risk public data), model `gemini-4-neon-high`, conversation `e6e9deee-4804-4708-a254-4d3bbddba118`. No Critical.

| # | Severity | Finding | Disposition |
|---|---|---|---|
| 1 | Important | `redo_item` loads the item unlocked: stale `is_public` in the hook, and lock order | accepted: confirmed; `lock=True` added |
| 2 | Important | Rewatching a public film outside the 25 loaded rows silently un-publishes it | accepted: confirmed (a consequence of the first Opus fix); `GET /api/watch/search` now returns `is_public` per film and the form uses it |
| 3 | Important | `watch_log.link` locks the title without locking the item | accepted: confirmed; item locked and refreshed first (no route calls it yet) |
| 4 | Minor | Hidden-by-disc wording in the form and confirmation | accepted: note in the form and the saved sentence |
| 5 | Minor | Two tests do not exercise their transition | accepted: seed fixed, hidden-hint test added |
| 6 | Minor | `bulk_delete` locks without an order | accepted: `order_by(Item.id)` |
| 7 | Minor | Guard regex and `server_default` drift | noted: `server_default` stays true on purpose (a change is a migration; ORM and Core inserts take the new default); follow-up |

Fixes made after the Gemini review are not re-reviewed by Gemini (per the gate rules); targeted tests and mutation checks cover them.

## Follow-ups (not in this PR)

Public cache header policy (#2), `/api/watch/*` smoke and job-token check (#4), `set_visibility` locks and conflict message (#6), the 25-entry reach of the admin toggle, `server_default` to false in a future migration, smoke denylist (#8).
