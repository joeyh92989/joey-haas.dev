# intake/commit

The commit of an intake sitting or one add bar entry (spec D8; the full rules are the
docstring in `__init__.py`). Split from the 1,371-line `intake/commit.py` in #1119, with no
change in behaviour: the same writes in the same order inside the caller's transaction. Nothing
here commits.

Imports run one way: `types` <- `rows` <- `comics` <- `single`, `sitting`. Import from
`intake.commit`, which re-exports the public names.

| Module | Holds |
|---|---|
| `types.py` | state sets, the 409 messages, `SittingGone`, `NothingToAdd`, `PhotosStillWaiting`, `Refusal`, `SeriesGrew`, `SittingCommit` |
| `rows.py` | `shelf_row`, validation refusals, `_shelf_item`, `_typed_garment`, seed garments |
| `comics.py` | series and loose-book planners, `_write_volumes`, `series_on_shelf_for`, `comic_adds_for` |
| `single.py` | `SingleAdd`, `commit_one` |
| `sitting.py` | `commit_sitting` and its phases: `_load_sitting_and_counts`, `_count_owned`, `_classify_entries`, `_plan_series`, `_make_loose_titles`, `_commit_rows`, `_write_all`, `_cleanup` |

Tests that patch `existing_volumes` target the module that reads it
(`intake.commit.single` or `intake.commit.sitting`).

A movie committed with a TMDB id, unless it is a want-list row (`owned_format` none, #1277), links to its watch-log title (found or created) through `shelf.commit.commit_items` -> `watch_log.link_new_items`, which reconciles the title's rating and finished watches onto the new disc (#1065). The whole commit is linked in a batch: missing titles are bulk-inserted and every title locked in one ordered pass, so the extra statements stay constant in the number of films (#1230). A new private disc linked to an already-public title inherits its visibility, so the title stays public (#1236).
