---
type: design
status: active
issue: [1331, 1332, 1333, 1334, 1335]
kind: fix
mode: auto
---

# Closet trip page, profile tap target and closet e2e mocks (#1331 to #1335)

## Problem

Five findings from a Gemini review (2026-12-27). Their suggested fixes were unverified, and
reading the code already disputes two of the claims.

| Issue | Claim | Reading of the code (each to be proven by a test) |
|---|---|---|
| #1331 | A trip id change crashes a tick and keeps the old trip on screen | True: the `[id]` effect clears refs and leaves state |
| #1332 | The `wore` mocks do not match the API | True |
| #1333 | `PROFILE` omits fields; the PATCH echo throws a `TypeError` | Omission true. `TypeError` false: `profileBody` sends the whole form, so `weekly_occasions` and `weekly_bike` are in the echo. The echo still drops `occasions` and an unchanged `rank_images` |
| #1334 | Trip tabs lack keyboard support | True |
| #1335 | Bike and photo-ranking checkboxes lack 44px on a phone | Bike false: `PROFILE_DAY` already sets `max-[700px]:[&_label]:min-h-11`. Photo-ranking true |

## Scope

In: `AdminClosetTrip.jsx`, `AdminClosetProfile.jsx`, their tests, `e2e/closet-mocks.js`, the
closet e2e specs. Out: backend, changelog (admin only), the other write routes the mock still
echoes.

## Decisions and tradeoffs (my call)

- #1331: `AdminClosetTrip` reads the id and renders a child with `key={id}`. A new id is a new
  instance, so no state or ref can carry over. The `epoch` counter and the reset effect become
  dead and are removed. Queued writes of the old trip still go out, to the old id.
- #1334: use the design system's `Tabs` (`components/ui/tabs.jsx`, Base UI), which
  `docs/design-system.md` names for sections of one page. The look changes from chips to
  underline tabs. Selection follows focus (`activateOnFocus`) is **not** set: the design system
  says Enter or Space selects.
- #1332, #1333: the mock copies `WoreOut`, the 201 and 204 status codes, the 404 for undoing a
  day with nothing worn, and `ProfileOut` with a PATCH merged onto a per-page profile.
- #1335: fix only the photo-ranking label, with `tap-phone` and layout classes scoped to 700px
  and below so the desktop does not change. Bike keeps its rule and gets a measuring test.

Second opinion: not run (low-risk).

## Tasks

Each task is test first: write the test, watch it fail for the stated reason, then fix.

1. **Trip id change (#1331).** Files: `src/pages/AdminClosetTrip.jsx` and its test. Tests: two
   trips, navigate between them with the second read held; the first trip's name and checkboxes
   are gone. Navigate to a malformed id; "No such trip" shows. A tick queued on the first trip
   does not draw on the second.
2. **Trip tabs (#1334).** Same files. Tests: only the selected tab is in the Tab order;
   ArrowRight, ArrowLeft, Home and End move focus; Enter selects; the panel is focusable and
   shows a focus ring class.
3. **Mocks (#1332, #1333).** Files: `e2e/closet-mocks.js`, `e2e/admin-closet.spec.js`. Tests:
   Wore this on Today shows the worn state; undo from History answers 204; a profile Save keeps
   the photo-ranking box as it was. Run the closet specs before and after.
4. **Tap target (#1335).** Files: `src/pages/AdminClosetProfile.jsx`, its test,
   `e2e/admin-closet.spec.js`. Test: every profile checkbox label measures 44px at 390px.

## Ship notes

No migration, no backend or settings change.

## Smoke check

`/admin/closet/trips/<id>`: arrow between the tabs. `/admin/closet/profile` on a phone: the
photo-ranking row is easy to tap.
