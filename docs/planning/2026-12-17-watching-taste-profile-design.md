---
type: design
status: done
pr: 1244
issue: 1067
epic: 933
kind: feature
mode: auto
---

# Watching: films and TV in the admin taste profile

Story 8 of `docs/planning/2026-12-14-watching-spike-findings.md` (decisions 2, 4, 9, 11). The watch log
(`watch_titles`, `watches`) feeds the admin taste profile; the public set and similarity stay as they are.

## Scope

- Log titles become `PickerItem`s of type `movie` or `tv`, built by `shelf/picker_routes.to_log_picker_item` and loaded
  by `load_log_items`. `pick_next` appends them to the rows it already loads.
- A film linked to a disc (`item_id` set) is skipped: the item carries its status, rating and facets, so it is read once.
  A title whose disc was deleted (`ON DELETE SET NULL`) has no link and is read again.
- `PickerItem` gains `episodes_watched` and `episodes_total`; `taste.engagement` gains a `tv` branch; `dropped` weighs
  as `abandoned`; `TYPE_SUFFIX` gains `tv` ("the show").
- No migration, route or UI.

## Decisions

- **Taste, not candidates.** Log items are `owned=False`, so no strategy pool holds them. That also keeps a log id out
  of `pick_events` (its FK is to `items`). TV stays outside `STRATEGIES` (`test_strategies.py` untouched).
- **Status mapping.** Film: any finished watch (`minutes_in` null) or `seen_before` is `finished` (so `BASE_WEIGHTS` and
  `FINISHED_FLOOR` weigh it); only a stopped watch is `paused`; nothing is `backlog`. Show: the stored `state`
  (`dropped` becomes `abandoned`, `watching` becomes `active`); with no state, `finished` if `seen_before`, `active`
  once watched, else `backlog`.
- **`dropped` in taste too.** The loader maps it, and `taste.ABANDONED = ("abandoned", "dropped")` accepts either, so
  the weighting does not depend on the loader.
- **Episodes.** `episodes_watched` is `watch_log.progress_count` (highest logged episode outside season 0);
  `episodes_total` is the snapshot's `number_of_episodes`, else the sum of its season counts. Show engagement is
  watched over total (1.0 once `finished`, `None` when a count is missing), so a show at least half watched and still
  active is an engaged reference (`IN_PROGRESS_WEIGHT`).
- **Linked seen-before is handled at read time.** A linked film marked seen-before stays `backlog` on its item, so
  `pick_next` reads it as `finished` (`to_picker_item(seen_before=True)`, from `load_seen_before_item_ids`), which gives
  it the finished weight and keeps it out of the candidate pool. An item already finished or abandoned keeps its status.
- **Known edge.** A hand-entered, unlinked movie plus an unlinked log title for the same film counts twice (spike
  decision 1); linking them in the admin item page resolves it.
- **Only `pick_next` reads the log.** `radar_load` and the public paths do not.
- **Facets** come from the TMDB snapshot through the existing `snapshot_tags` and `FACET_MAP` (source `tmdb`).
- **Similarity** stays games-only: `external_id` is `None`, and `score_pool` / `similarity` are untouched.
- **Public unchanged.** Log tables stay out of `PUBLIC_REVISION_TABLES`; `load_public_next_inputs` still reads items only.

## Files

`backend/shelf/picker_items.py`, `backend/shelf/picker.py` (`TYPE_SUFFIX`), `backend/shelf/picker_routes.py`,
`backend/taste.py`, `backend/CLAUDE.md`, `backend/tests/test_watch_taste.py`.

## Tests (`tests/test_watch_taste.py`)

Builder: status for each film and show case, specials excluded from episode counts, facets and runtime. Taste: `tv`
engagement, a seen-before title weighs at least `FINISHED_FLOOR`, `dropped` equals `abandoned`, `TYPE_SUFFIX["tv"]`,
`tv` not in `STRATEGIES`. Real Postgres: a linked film is read once, an unlinked one after its disc is deleted, Play Next
counts log titles toward `profile_size` but never picks them or writes a shown event, and the public inputs and
`PUBLIC_REVISION_TABLES` do not see the log.
