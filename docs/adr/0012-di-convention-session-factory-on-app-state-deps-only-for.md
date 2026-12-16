---
status: accepted
date: 2026-12-16
issue: 1107
plan: docs/planning/2026-12-16-review-router-di-design.md
---
# 0012. DI convention: session_factory on app.state, a Deps dataclass only for extras, install(app, deps)

## Context
Every router was a closure over its session factory, provider factory and lock. That blocks lifting the large routers out of their closures (packaging spike stories 13 to 17) and left `opinion_job` holding one session across the model call, patched over by `release_transaction` (#645). `closet_review_routes.py` is the first router on the new shape, and the shape is fixed once here before the bigger routers copy it. Prototype E5 in the packaging spike showed the lift works: handlers take `deps: ReviewDeps = Depends(get_deps)` where they used a closure variable, and 4 test call sites move to `install(app, deps)`.

## Options
- **Keep the closure factory.** No test edits, but the router cannot be split or lifted, and state stays hidden inside the factory call.
- **A per-router `Deps` holding the session factory too.** Each router carries its own copy of the same field, and session-only routers (journal, shelf lists, submissions admin, closet insights) would need a `Deps` class with one field.
- **`Depends(get_session)` reading `app.state.session_factory`, plus a `Deps` only for extras.** The factory is set once on the app; a router that needs a provider, lock, clock or cache holds those on a dataclass installed at `app.state.<name>`.
- **Initialise `app.state` in a lifespan handler.** Rejected: `main.py` builds the app at import, and the schema check and openapi tests do not run lifespan, so `app.state` would be empty there.

## Decision
`session_factory` lives on `app.state` once, read by `core.deps.get_session` and `get_session_factory`. A router that has extras (provider factory, lock, clock, per-app caches) defines a `Deps` dataclass with those fields only, a `get_deps` dependency, a module-level `router`, and `install(app, deps)` that sets `app.state.<name>` and includes the router; it is called once per app. `core.deps.state_of(request, name, installer)` is the single helper that reads `request.app.state`, and a missing attribute raises a `RuntimeError` naming the `install` call. Session-only routers use `get_session` with no `Deps`. Stateless factories stay as they are. Tests build an app, set `app.state.session_factory`, and call `install`.

## Gives up
Every test app must set `app.state.session_factory` (one line per app). `app.state` is untyped, so `state_of` and its error message stand in for static checks. Lifting a closure reindents the whole body (this PR: about 1,050 raw diff lines for a 663-line file, 439 with `git diff -w`), so lift PRs are read with `-w`.

## Hard to undo
Later routers (stories 11 to 19) copy this shape and their tests set `app.state.session_factory`; changing the convention afterwards touches every converted router and test app.

## Sources
- docs/planning/2026-12-16-review-router-di-design.md
- docs/planning/2026-12-14-backend-packaging-spike-findings.md (Recommendation 5, prototype E5)
- backend/core/README.md (`deps.py`)
