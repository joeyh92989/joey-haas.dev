---
type: design
status: done
kind: fix
mode: auto
---

# #800: the 3D want-list e2e test is flaky

## Problem

`e2e/admin-site.spec.js` "3D shelf want list: ?at=want and the rail entry open
the Want list" failed at its "Out now" heading check (line 782) on PR #798
(1 of 2 runs), PR #799 (2 of 4) and main (1 of 3, run 48084585055), across
diffs that share no code it reaches.

## Finding

The failed main run's report (`playwright-report-admin-3d`, its page snapshot
at the moment of failure) shows the panel complete: `region "Out now 1"` with
its heading, Fixture Quest, Preorders, and the rail's "Want list 2 games". The
data arrived; it arrived after the assertion's default 5 s.

This describe block builds the canvas with `?quality=low`, which CI draws on
software GL at about a core-second a frame (the block's own comment, and
`Shelf3D.jsx`), on a 4-vCPU runner shared by several workers. The main thread
is starved, so the routed `next` body's render lands late. Locally (GPU) the
test passed 25 of 25 (`--repeat-each=25`, 39 s). The app is not wrong: the
test gave its first data-dependent check the default budget, where the block's
other waits after load give 20 to 30 s.

## Fix

- The first assertion that needs the `next` data waits up to 20 s, as the
  block's other post-load waits do; the box-click test's final data check gets
  the same.
- The admin config keeps a trace for each failed test (`retain-on-failure`).
  `on-first-retry` recorded nothing, since the suite has no retries; traces
  only cost artifact space on a failure, which the report already uploads.

Out of scope: retries (they would hide the next real flake), and making
software-GL frames cheaper.

## Tasks

1. `frontend/e2e/admin-site.spec.js`: 20 s on the "Out now" heading and on the
   box test's Fixture Quest check, with a comment saying why. Verify: the test
   passes locally; CI `e2e-admin-shard (3d)` green.
2. `frontend/playwright.admin.config.js`: `trace: 'retain-on-failure'`.

Ship notes: no migration, no smoke-pinned output, test-only (no changelog entry).
