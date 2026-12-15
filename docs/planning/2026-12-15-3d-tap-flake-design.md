---
type: design
status: done
pr: 1152
issue: 1149
epic: 366
kind: fix
mode: auto
---

# 3D shelf phone e2e: "no case answered a tap" (#1149)

## Root cause (test-side race, reproduced)

The test measures `stage.boundingBox()` once, then taps at fixed fractions of it.
Failed-run trace (run 49474308473, artifact `playwright-report-admin-3d`): every tap
landed at y = 846 to 1028 on a 844 px viewport, so all were off screen and hit nothing.
The stage box had y = 703 (page at scrollY 0) instead of about -8 (scrollY 711).

Sequence: the Want list opening smooth-scrolls the stage to the top (`Shelf3D.jsx`
`scrollIntoView({behavior:'smooth'})`). The test taps Close and then "Browse the shelf"
while that animation is still running. Playwright logs "element is not stable", retries,
and its retry scrolls with `block: 'end'`, which puts a button near the page top at the
viewport bottom: scrollY becomes 0 and the stage leaves the screen. The stale box then
puts every tap below the viewport.

Reproduced locally with CDP CPU throttling (rate 2, 4 workers): 2 of 24 runs failed with
box y 703.4 and scrollY 0. A probe of `scrollTo`, `scrollBy`, `scrollIntoView` and `focus`
showed no page script touching scroll at the jump (scroll event to 0 about 50 ms after
the smooth scroll lands at 703), so the app is not at fault.

## Fix

In the phone tests: wait for the page scroll to settle before tapping, and measure the
stage box fresh inside each `toPass` attempt after `scrollIntoViewIfNeeded()`.
No timeout change, no retry added.
