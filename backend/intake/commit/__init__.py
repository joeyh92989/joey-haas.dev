"""Committing a sitting: its entries become items or garments (spec D8).

Shelf entries go through `shelf.commit.commit_items`, the create path `/bulk` uses,
so a sitting writes the same rows the photo importer did (AC 6): the write
rules (`formats.py`, `comics/domain.py`), duplicates skipped, playthroughs seeded,
new items private. Every row is checked first, so a refusal maps back to
its entry and nothing is written until it is fixed (all or nothing).

An entry's state decides what happens to it:

- exact, ready, typed: written (`added`);
- owned: not written, counted once per title (`already_owned`);
- ignored: cleared, not counted;
- check, probable (not yet confirmed), reading: kept in the sitting to come
  back to (`skipped_kept`).

A comic is one row per series, so its entries (written or owned) are never
dropped as repeats: their issues are joined into one new row, or added to
the series already on the shelf by Got it's rule (`issues_added`). The
issues a series gains are the typed ones its volumes did not hold before
this commit, so they are written loose as typed, in a sitting and in the
add bar alike. The collected books Details typed (`payload.books`) are
volumes too, written by the same code as a photographed book. A series
gaining neither issues nor a volume is `already_owned`; one gaining only a
volume is grown. Each series already on the shelf is also reported on its
own (`series_grew`): the issues it gained, the ones it held already, the
typed books it gained (`books_added`), and its
run before and after, for Done's "Series that grew".

A photo not yet read (uploaded, reading or failed) is kept too, and counted
as `photos_waiting`: committing mid-read never loses a photo. The sitting
goes once nothing is kept, and its photos with it. A commit that would
change nothing -- only kept entries, or no entries while photos still wait
-- is a 409 in intake's words, never a deletion.
"""

from intake.commit.comics import comic_adds_for, series_on_shelf_for
from intake.commit.rows import SeedGarment, is_seed, shelf_row
from intake.commit.single import SingleAdd, commit_one
from intake.commit.sitting import commit_sitting
from intake.commit.types import (
    KEPT,
    NOTHING_TO_ADD,
    PHOTOS_STILL_WAITING,
    SITTING_GONE,
    WAITING_PHOTOS,
    WRITTEN,
    NothingToAdd,
    P,
    PhotosStillWaiting,
    Refusal,
    S,
    SeriesGrew,
    SittingCommit,
    SittingGone,
)

__all__ = [
    "KEPT",
    "NOTHING_TO_ADD",
    "PHOTOS_STILL_WAITING",
    "SITTING_GONE",
    "WAITING_PHOTOS",
    "WRITTEN",
    "NothingToAdd",
    "P",
    "PhotosStillWaiting",
    "Refusal",
    "S",
    "SeedGarment",
    "SeriesGrew",
    "SingleAdd",
    "SittingCommit",
    "SittingGone",
    "comic_adds_for",
    "commit_one",
    "commit_sitting",
    "is_seed",
    "series_on_shelf_for",
    "shelf_row",
]
