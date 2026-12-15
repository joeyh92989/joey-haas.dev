# core

Shared backend plumbing that domains import. Two modules (#1101, epic #961):

| Module | Holds |
|---|---|
| `auth.py` | `require_admin` (the admin session, or the nightly job token on `JOB_ROUTES` only), `JOB_ROUTES`, and the two private helpers that match a job route. Its logger is `core.auth`, so the `job token accepted` line carries that name. `auth.py` at the backend root (the Google sign-in router, `session_admin`) stays where it is; `core/auth.py` imports `session_admin` from it. |
| `item_helpers.py` | The item write rules and source-record helpers `items.py`, `comics_routes.py`, `recommendations_routes.py` and `intake/` share: `_http_error_for`, `_copy_fields`, `_write_fields`, `_check_disc_format`, `_is_comic`, `_apply_detail`, `_retag_game`, `_backfill_platform`, `_release_date`. |

## Dependency rule

One way only: domains import `core`; `core` never imports a domain route module
(`items`, `comics_routes`, and so on). It may import pure modules (`comics`, `formats`,
`tags`, `models`, `sources`, `auth`). This is what lets a domain move without a cycle
between two domains.

Both modules were moved from `items.py` without any change to behaviour; the function
bodies are unchanged. Add to `core/` only what several domains need and no domain owns.
