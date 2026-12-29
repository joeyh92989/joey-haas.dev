---
type: design
status: done
issue: [1331, 1332, 1333, 1334, 1335]
kind: fix
mode: auto
pr: 1351
---

# Closet trip page, profile tap target and closet e2e mocks (#1331 to #1335)

## Problem

Five findings from a Gemini review (2026-12-27). Their suggested fixes were unverified, and
checking them in code and tests disproved one claim and parts of two others.

| Issue | Claim | Result |
|---|---|---|
| #1331 | A trip id change crashes a tick and keeps the old trip on screen | False on the real route: `App.jsx` mounts the page with `key={id}`, and `AdminLayout` keys its error boundary by pathname. It reproduces only when the page is mounted without both |
| #1332 | The `wore` mocks do not match the API | True |
| #1333 | `PROFILE` omits fields; the PATCH echo throws a `TypeError` | Omission true. `TypeError` false: the page sends the whole form. The echo's real fault was dropping an unchanged `rank_images`, so the box read unchecked |
| #1334 | Trip tabs lack keyboard support | True |
| #1335 | Bike and photo-ranking checkboxes lack 44px on a phone | Bike false: `PROFILE_DAY` already gives 44px. Photo-ranking true (26px) |

## Scope

In: `AdminClosetTrip.jsx`, `AdminClosetProfile.jsx`, their tests, `e2e/closet-mocks.js`, the
closet e2e specs. Out: backend, changelog (admin only), the other write routes the mock still
echoes.

## Decisions and tradeoffs (my call)

- #1331: no app change. A keyed child was written and then reverted as a second key on the
  same id. One test through the real route table guards the behaviour; it fails only if both
  existing keys go.
- #1334: use the design system's `Tabs` (`components/ui/tabs.jsx`, Base UI), which
  `docs/design-system.md` names for sections of one page. The look changes from chips to
  underline tabs. Selection follows focus (`activateOnFocus`) is **not** set: the design system
  says Enter or Space selects. Two overrides: the focus ring sits outside the tab, as on every
  other closet control (the shared look draws it inside), and the panel keeps the page's text
  size.
- #1332, #1333: the mock copies `WoreOut`, the 201 and 204 status codes, the 404 for undoing a
  day with nothing worn, and `ProfileOut` with a PATCH merged onto a per-page profile.
- #1335: fix only the photo-ranking label, with `tap-phone` and layout classes scoped to 700px
  and below so the desktop does not change. Bike keeps its rule and gets a measuring test.

Second opinion: not run (low-risk).

## Tasks

Each task is test first: write the test, watch it fail for the stated reason, then fix.

1. **Trip id change (#1331).** File: `src/pages/AdminClosetTrip.test.jsx`. Through the real
   `App` routes, a new id with its read held drops the first trip's heading, and a malformed id
   shows "No such trip".
2. **Trip tabs (#1334).** Same files. Tests: only the selected tab is in the Tab order;
   ArrowRight, ArrowLeft, Home and End move focus; Enter selects; the panel is focusable and
   shows a focus ring class. The browser suite measures the ring.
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
