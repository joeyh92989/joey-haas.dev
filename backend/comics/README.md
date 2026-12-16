# comics

The comics domain, moved out of the flat `backend/` layout (#1106, epic #988). A pure move: no behaviour change.

| Module | Role |
|---|---|
| `domain.py` | Pure rules: the range parser, marks, pull weeks, title kinds. Truly pure: no SQLAlchemy and no models import. Held to the purity guard and pyright strict. |
| `store.py` | The async queries and writes: `load_holds`, `load_holds_many`, `sync_marks`, `issues_read_many`, `read_numbers_many`, `run_for_items`. Imports the rules from `domain.py`; not under the purity guard. |
| `contents.py` | Pure parser for a volume's contents text. Held to the purity guard. |
| `models.py` | `ComicIssue`, `ComicVolume`, `ComicVolumeCollect`. `models.py` re-exports them, so Alembic and old imports still work. |
| `issues.py` | Comic Vine issue sync for followed series. |
| `metron.py` | Metron contents lookup and matching. |
| `routes.py` | Admin routes (pull list, volumes, contents parse, sync). |
| `schemas.py` | Response bodies of `routes.py`. |

Rules and history: `backend/CLAUDE.md` (comics sections) and `docs/planning/2026-12-16-comics-package-design.md`.
