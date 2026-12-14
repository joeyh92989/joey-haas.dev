---
type: plan
status: done
pr: 1138
issue: 844
epic: 812
kind: UI (admin)
mode: auto
---

# Closet fit check: Paste a link in Match this (#844, epic #812)

Design: [`2026-12-10-closet-fit-check-design.md`](2026-12-10-closet-fit-check-design.md) (D4).
Backend: #842 (route, PR #1126) and #843 (overlap and gap, PR #1127), both merged.

## Problem

The fit-check route (`POST /api/closet/fit-check {url, colour?}`) answers "should I buy this?"
for a product link, but nothing calls it. While shopping, the owner has a link, not the piece.
Match this on Closet Today has "From the closet" and "From a photo" and needs a third way in.

## Scope

In:
- A third mode in the Match this sheet (`MatchBody`, `frontend/src/pages/AdminClosetToday.jsx`).
- A new component `frontend/src/components/ClosetFitCheck.jsx`. It holds the link form, the
  pending state, the colour chips (each re-POSTs with that colour), the answer, and the
  refused, no_photo, busy (429) and error states.
- The copy lives in `adminCopy.closetToday`.
- A Vitest suite, an admin e2e state with a mocked route, and a changelog entry.

Out:
- Any backend change. `backend/closet_today_routes.py` is not touched; lane H owns it.
- A wishlist or saving a checked product (out of scope in the epic).
- Sizes, material and pattern in the answer.

## Solution

```mermaid
stateDiagram-v2
  [*] --> Empty: mode "From a link"
  Empty --> Pending: Check (url)
  Pending --> Read: 200 state=read
  Pending --> Refused: 200 state=refused
  Pending --> NoPhoto: 200 state=no_photo
  Pending --> Busy: 429
  Pending --> Error: 4xx/5xx/network
  Read --> Pending: colour chip (url, colour)
  NoPhoto --> Pending: colour chip
  Busy --> Pending: Try again (same request)
  Refused --> Pending: edit link, Check
  Error --> Pending: Check
```

### Mockup (the spec)

The chosen file is `mockups/2026-12-14-closet-fit-check-ui/direction-a-answer-first.html`
("A. Answer first"), with `index.html` beside it. The mockups are gitignored and stay in the
folder for Joey.

- **Directions not chosen:**
  - *B, Stacked sections:* everything is open. The overlap warning and the gap end up about two
    phone screens down.
  - *C, One block at a time:* a chip row picks one block, which hides the overlap warning until
    tapped.
- **Why A (my call, the designer's pick):** the three verdict lines ("Fits 3 occasions", "You own
  2 like it", "Fills a gap") are the buying decision. They land above the fold on a phone with the
  colour chips, and each opens its details through the collapsed-panel rule
  (`docs/design-system.md`), which the Never-rules and funnel panels on Today already use. A
  adds no new pattern.

Screens and states, top to bottom:
1. **Mode row.** "From the closet", "From a photo" and "From a link", all `btn()` + `PRESSED`,
   with `aria-pressed` on the link mode. At 400px the row wraps to two lines, which is accepted.
2. **Link form.** A visible label "Product link", `input type="url"`, `inputMode="url"`,
   `autoComplete="off"`, and a "Check it" button (primary). Submitting an empty or whitespace-only
   link does nothing. `aria-invalid` is set on the field after a `refused` answer.
3. **Pending.** One always-mounted `role="status"` region. It says "Checking the link…" (`checking`) plus the
   hint line, and later the result summary. Skeleton blocks stand in for the answer, and focus
   never moves. Check and the chips use `aria-disabled` (not `disabled`), so focus stays put.
4. **Product header.** The colour's photo (`image_url` of the chosen colour, else the first one)
   as a thumbnail, then title, then a mono line: brand · price · category · warmth n of 5 ·
   formality n of 5.
5. **Colour chips.** Shown when `colours.length > 1`. They use the existing chip look
   (`chipClasses.js`) plus a small swatch. The swatch is the piece's `primary_hex` for the chosen
   chip and a neutral dot for the others, because the response carries no hex per colour. Each
   chip has `aria-pressed`, under a visible "Color" label. Tapping one presses it at once and
   re-POSTs `{url, colour: external_id}`. The old answer is replaced by the skeleton, because it
   described another colour.
6. **Judged on.** A muted line, "Judged on a typical day for its warmth, {low}° to {high}°".
7. **Should I buy this?** An `h3` and three collapsed panels, each a button with
   `aria-expanded`, `aria-controls`, a caret, a title and a mono summary, shut on arrival:
   - **Fits:**
     - The title is "Fits n occasion(s)", or the server's `message` when `fits` is empty.
     - Inside, per occasion: the occasion name, the pairs line ("Pairs with 14 bottoms, 9
       shoes"; any relaxed steps are noted), and up to 3 sample outfits drawn with the existing
       `OutfitBoard` tile look.
   - **Overlap:**
     - The title is "You own n like it" (warn bar at 2 or more), "You own 1 like it", "Nothing
       like it in your closet" or the no-colour line. The mono summary is the key.
     - Inside: the owned pieces as swatch and name rows.
     - The block is hidden when `overlap` is null.
   - **Gap:**
     - The title is "Fills a gap" (ok bar) when `gap.fills`, "Matches a gap it would not fill"
       when there are matches but none fills, else "No recurring gap for it".
     - Inside: one row per match (occasion, band, count, a fills tag, and `top_stage` when there
       is one), then "From {plans_read} plans in the last 90 days".
     - The block is hidden when `gap` is null.
   - The bars repeat the words in `--ok` and `--warn`; colour never carries meaning alone.
8. **refused.** The server's `message` is shown in the `admin-error` `role="alert"` under the
   field. No answer block.
9. **no_photo.** The product header and the colour chips stay, because another colour's photo may
   work. The server's `message` goes in the alert, and there is no verdict.
10. **Busy (429).** The server's detail goes in the alert, with a "Try again" button that repeats
    the same request. Any answer already shown stays.
11. **Other errors.** 422 and 503 show their detail through `errorMessage`. 401 and 403 show the
    page's session-ended text. A network failure shows `ACTION_ERROR`.

### Interactions and correctness

- **One request at a time from this component.** While a check is pending, Check, the chips and
  Try again do nothing, so the client never causes its own 429.
- **Stale responses are dropped.** Each request takes a sequence number, and a response that is
  not the latest one is ignored. Closing the sheet or switching mode unmounts the component, and
  no state is set after unmount.
- **The sheet's existing photo and closet modes are unchanged.** Picking a closet piece or a photo
  still closes the sheet and plans around it. The link mode keeps the sheet open, because the
  answer is read inside it.
- **Theme and responsive.** Both themes come from tokens only. The garment `primary_hex` swatch is
  the one raw colour, as `Swatch` already does. Phone at 400px and desktop.

## Decisions and tradeoffs

- **No store photo (CSP).** The production `img-src` (`render.yaml`) allows no store hosts, so the
  product's `image_url` would be blocked and show an empty box. The thumbnail draws the tagged
  piece's colour instead (`primary_hex`, else the `--gc-*` family, else neutral). Widening the CSP
  is a production setting change; a served thumbnail is a follow-up.
- **Answer inside the sheet (my call).** The plan card stays untouched. Turning a fit check into a
  plan would make the owner think they were planning, when they are only deciding whether to buy.
- **Label "From a link" (my call).** It matches "From the closet" and "From a photo". The issue's
  "Paste a link" names the feature, as the design doc's "Take a photo" did. The field label still
  says "Product link".
- **New component file.** `AdminClosetToday.jsx` is already 1199 lines.
  `ClosetFitCheck.jsx` takes its own `apiFetch`, as `ClosetWhatIf.jsx` does, so the page's
  `call()` and its busy and plan state are not shared. Match this's plan calls are a different
  flow.
- **No hex per colour chip.** The resolver gives a colour name and an image, not a hex. A
  neutral dot is honest, and a guessed swatch would not be.
- **Copy** went through the `writer` agent (sdlc-writing); see the Copy section.
- **No backend change.** The response shape is fixed by #842 and #843.

## Sources

- `docs/design-system.md`: the collapsed-panel rule, chips and alerts.
- `frontend/CLAUDE.md`: tokens and theming, `*Classes.js` modules, no `window.confirm`.
- `frontend/src/pages/AdminClosetToday.jsx`: `MatchSheet` at :115, `MatchBody` at :132.
- `frontend/src/components/ClosetWhatIf.jsx`: a separate Today component with its own fetch and
  a `role="status"` region.
- `frontend/src/lib/api.js`: `apiFetch` and `errorMessage`.
- `backend/closet_fitcheck_schemas.py`: `FitCheckOut`.
- `backend/CLAUDE.md`: the Fit check bullet (states, 429, 503).
- The researcher's map of Match this (session notes).

## Copy

Drafted by the `writer` agent (sdlc-writing, `docs/voice.md`: American spelling on screen). Keys
go into `adminCopy.closetToday`; server messages (refused, no_photo, 429) are shown as sent.

```js
fromLink: 'From a link',
linkLabel: 'Product link',
check: 'Check it',
checking: 'Checking the link…',
checkingHint: 'This can take up to about half a minute.',
recheck: 'Checking {colour}…',
colourLabel: 'Color',
judgedOn: 'Judged on a typical day for its warmth, {low}° to {high}°',
question: 'Should I buy this?',
fitsSummary: 'Fits {n} occasion this week',
fitsSummaryPlural: 'Fits {n} occasions this week',
fitsNone: 'No occasion this week suits its formality.', // when fits is [] and no message
pairsLine: 'Pairs with {list}',
fitSlotNames: {
  top: ['top', 'tops'], bottom: ['bottom', 'bottoms'],
  shoes: ['pair of shoes', 'pairs of shoes'], outer: ['coat', 'coats'],
  mid: ['mid layer', 'mid layers'], accessory: ['accessory', 'accessories'],
},
overlapNone: 'You own none like it.',
overlapSome: 'You own 1 like it.',
overlapWarn: 'You own {n} like it already.',
overlapNoKey: 'Its color could not be read, so there is nothing to compare.',
overlapSummary: '{colour} {category}, formality {f}', // category as sent, no suffix plural
gapFills: 'It fills a gap the planner keeps running short on.',
gapNoFill: 'The planner runs short here, but this would not fill it.',
gapNone: 'The planner has not run short on the same slot twice.',
gapMatch: '{occasion}, {band}° mornings: short on {n} days', // n >= 2 always (GAP_RECURRING)
gapRead: 'From {n} plans in the last 90 days',
gapReadOne: 'From 1 plan in the last 90 days',
gapFillsTag: 'Fills it',
gapNoFillTag: 'Would not fill it',
topStage: 'Most cut by the {rule} rule',
tryAgain: 'Try again',
```

The panel titles in the Solution section use these strings (the Solution wording is a summary).
Changelog bullet, under a new `## 2026-12-14` heading (or today's, if one has landed):

- Closet: "Match this…" can now check a product link before I buy. It offers the colors, shows
  what the piece goes with in the closet, counts how many like it I own, and says whether it
  fills a slot the planner keeps running short on.

## Open questions

None blocking. Showing sizes is left for later.

## Smoke check

No smoke change. The route's 401 is already pinned by `scripts/smoke.sh` (#842), and this PR
changes no title, header or route.

## Tasks

Execution: Sonnet implementers, one at a time, TDD (Vitest first).

### Task 1: `ClosetFitCheck` component and copy

Files: `frontend/src/components/ClosetFitCheck.jsx` (new), `ClosetFitCheck.test.jsx` (new),
`frontend/src/content/adminCopy.js` (the `closetToday` keys), and `closetClasses.js` (new class
strings only, if needed).

Acceptance:
- Every state above renders as the mockup at 400px and desktop, in both themes, using tokens only.
- The tests stub `fetch`, in the style of `AdminClosetToday.test.jsx`'s `stub`:
  - Check POSTs JSON `{url}` with the URL trimmed. An empty URL sends nothing.
  - Pending shows the status text, and controls are `aria-disabled`.
  - `read` shows the title, the meta line, the chips (when there are 2 or more) and the three
    panels, shut. Opening one shows its details (pairs line, sample outfit names, owned pieces,
    gap rows with band, count and fills tag, and "From n plans").
  - A chip click POSTs `{url, colour}` with the chip's `external_id`, and the chip reads
    `aria-pressed="true"` at once.
  - A slow first response that lands after a second one is ignored (sequence guard).
  - `refused` shows the message in the alert and sets `aria-invalid`.
  - `no_photo` keeps the header and chips and shows the message.
  - A 429 shows the detail and Try again, and Try again repeats the same body.
  - A 503 or 422 detail is shown, and a network failure shows the generic error.
  - `fits: []` shows the server message as the Fits title.
  - Null `overlap` or `gap` hides that panel. Overlap at count 0, 1 and 2 (warn) and a null key
    each show the right title.
- ESLint and Prettier are clean (`npm run lint`, `npm run format:check` or the repo's
  equivalents).

### Task 2: wire into Match this, e2e, changelog

Files: `frontend/src/pages/AdminClosetToday.jsx` (`MatchBody` only: the third mode button and
rendering `ClosetFitCheck` when `mode === 'link'`), `AdminClosetToday.test.jsx` (the mode
switch), `frontend/e2e/closet-mocks.js` (a `POST /api/closet/fit-check` fixture: a `read` body
with synthetic content and two colours, and a `no_photo` body for a second colour),
`frontend/e2e/admin-closet.spec.js` (a "Match sheet, link" state: open the sheet, From a link,
type a link, Check, open the three panels), and `frontend/changelog.md` (one bullet).

Acceptance:
- The mode buttons are exclusive (`aria-pressed`). The closet and photo flows are unchanged, and
  their existing tests pass.
- The e2e state passes against the mocked route, and its a11y check (if the STATES harness runs
  axe) is clean.
- The changelog bullet goes under today's date heading, or under an existing heading for today
  if one has landed. If a new heading breaks the home visual baselines, run
  `gh workflow run update-visual-baselines.yml --ref 844-fit-check-ui`, then push an empty
  commit.
- Full gates: `npm test` (frontend), lint and format, `VITE_DAILY_SALT=local npm run build`,
  and the admin e2e spec for closet.

### Finish

- An Opus whole-branch review, `/code-review`, and the Gemini final (skipped if the quota is
  spent).
- Screenshots at desktop and phone width, in both themes, of the read answer (panels shut and
  open), no_photo and busy. They go to `scratchpad/lane-i-844-shots/` and are compared against
  the mockup.

## Ship notes

No migration and no backend change. A frontend-only deploy.

## Second opinion

Gemini plan gate (Antigravity): **fix first**, 10 findings. All accepted. The amendments below
are binding and override the text above wherever they differ.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `MatchBody` shows the closet grid and its error in any mode | Critical | accepted: A1 |
| 2 | Plan fields do not match `FitCheckOut` (`low == high` always, raw band, rule and occasion keys, price and currency, nullable fields) | Critical | accepted: A2 |
| 3 | The concurrency model contradicts itself; no abort on unmount; prior answer lost on error; Try again drops the colour | Critical | accepted: A3 |
| 4 | Wrong chip module (`chipClasses` pill) and wrong outfit drawing (`OutfitBoard`) | Important | accepted: A4 |
| 5 | `aria-disabled` unstyled; native URL validation; `aria-describedby`; sticky `admin-error` in the sheet; double announcement; focus ring clipped | Important | accepted: A5 |
| 6 | Verdict rows with nothing to open; a slot with count 0 and no outfits; the photo mode is a label and takes no `aria-pressed` | Important | accepted: A6 |
| 7 | `STATES` runs no axe; the no_photo colour never clicked; Vitest gaps; typecheck and knip missing | Important | accepted: A7 |
| 8 | The sheet body can widen; the input is 40px; mockup sizes are off the type and spacing scales | Important | accepted: A8 |
| 9 | Verdict titles too long for one line; missing copy keys; raw category keys | Minor | accepted: A9 |
| 10 | The grouped verdict panel is a new variant for `design-system.md`; fixtures should come from `FitCheckOut` | Minor | accepted: A10 |

### Amendments

- **A1. Mode isolation.**
  - In `MatchBody`, render the garment grid, its loading line and its empty state only when
    `mode === 'closet'`.
  - Clear `error` on every mode switch.
  - The photo mode stays a `<label>` file picker with no `aria-pressed`. Only "From the closet"
    and "From a link" take `PRESSED` and `aria-pressed`.
  - Test: switch closet → link and the grid is gone.
- **A2. Response formatting.** A pure helper `frontend/src/lib/fitCheck.js` (`// @ts-check`, its
  own test) does all of it:
  - **Judged-on line:** when `weather.low === weather.high` (always, today), it reads
    `judgedOnOne` ("Judged on a typical {temp}° day for its warmth"); otherwise `judgedOn`.
  - **Occasions:** shown through the existing occasion labels.
  - **Bands and rules:** shown through `closetInsights.js`'s band and rule words. The rule line is
    `topStage: 'Most often cut by: {rule}'`.
  - **Price:** `price` plus `currency`, formatted with `Intl.NumberFormat` (currency style). A
    null price or currency drops the part.
  - **Meta line:** null parts are dropped.
  - **Colour name:** a null name shows the colour's `title`. When the resolver's fallback title
    "No colour listed" comes through, it is shown as "No color listed".
  - **Nulls:** a null `piece` (no_photo) shows no meta, no judged-on line and no verdict. Empty
    `colours` shows no chips. A null `primary_hex` falls back to the `--gc-*` family colour, as
    `Picture` does, else neutral.
- **A3. Concurrency (one model: strictly serial).**
  - While a request is pending, the submit button, the chips and Try again do nothing, and Enter
    is guarded in `onSubmit`.
  - An `AbortController` per request is aborted on unmount. An aborted fetch sets no state.
  - The answer shown (`answer`) is kept apart from the request in flight. A chip re-check shows
    the skeleton, but on any failure (429, 4xx, 5xx, network) the previous `answer` and its
    pressed chip come back, with the error in the alert.
  - Try again replays the exact failed body, colour included. Chips post the checked
    `answer.url`, not the field's live text.
  - The "slow first response is ignored" test is replaced by an unmount-while-pending test (no
    state update, no console error) and a test that a click while pending sends nothing.
- **A4. Components.**
  - Colour chips use `chipBtn` (`closetClasses.js` / `button-variants.js`, the Closet chip with
    the 3px accent bar), keeping the swatch's spacing on phones.
  - Sample outfits are `OutfitSwatches` rows with the names, as the mockup draws them, not
    `OutfitBoard`.
- **A5. Accessibility.**
  - `aria-disabled` gets styles (`aria-disabled:opacity-55 aria-disabled:cursor-default`); the
    pressed chip stays at full opacity.
  - The form takes `noValidate`. The URL check is the server's.
  - On `refused`, the field gets `aria-invalid` and `aria-describedby` set to the alert's id. Both
    clear on edit.
  - One always-mounted `sr-only` `role="status"` carries pending and the read summary only. Errors
    go to the alert alone.
  - The `admin-error` inside the sheet is not sticky (`static`).
  - The verdict box has no `overflow-hidden`, or the focus rings must be inset. The focus ring
    must show.
- **A6. Empty blocks.**
  - A verdict with nothing to open (`fits: []`, overlap with count 0 or a null key, gap with no
    matches) is a static row with no button. The gap summary still shows `plans_read`.
  - Inside Fits, a slot with count 0 reads as such, and `outfits: []` shows no sample rows.
- **A7. Tests and gates.**
  - The Vitest cases add:
    - 401 and 403 (session ended)
    - unmount while pending
    - `aria-disabled` blocking clicks and Enter
    - one colour (no chips)
    - the `gapNoFill`, `gapNone` and `gapReadOne` titles, and `top_stage`
    - `relaxed` steps
    - `outfits: []`
    - the chip-failure restore
  - A dedicated Playwright test in `admin-closet.spec.js`:
    - check a link, open the three panels, then tap the second colour (the no_photo fixture)
    - run axe inside `dialog[open]`, the 44px phone tap targets, and no horizontal overflow at
      390 and 1280 in both themes, with the spec's existing helpers where they exist
  - The gates add `npm run typecheck` and `VITE_DAILY_SALT=local npm run knip`.
- **A8. Layout.**
  - `TODAY_SHEET_BODY` gains `grid-cols-[minmax(0,1fr)]`, with `min-w-0` on flex children and long
    titles and URLs wrapping.
  - The link input uses `Input` with `tap-phone`.
  - Font sizes stay at or above the 12px floor, and spacing stays on the `--space-*` scale
    (`typeScale.test.js`, `classSpacing.test.js`).
- **A9. Copy changes (my call; the writer's sentences move into the panel bodies).**
  - Titles:
    - `gapFills: 'Fills a gap'`
    - `gapNoFill: 'A gap it would not fill'`
    - `gapNone: 'No recurring gap'`
    - `overlapNone: 'Nothing like it owned'`
    - `overlapSome: 'You own 1 like it'`
    - `overlapWarn: 'You own {n} like it'`
    - `overlapNoKey: 'Color not read'`
  - Body lines: `gapFillsBody` and `gapNoFillBody` take the writer's sentences, and
    `gapNoneBody` is "The planner has not run short on the same slot twice."
  - `overlapSummary` uses the category label (`categoryLabel`), not the key.
  - Added keys:
    - `meta: 'warmth {w} of 5 · formality {f} of 5'`
    - `noPhotoThumb: 'No photo'`
    - `judgedOnOne`
    - `readSummary` (the status text after a read: '{title}: fits {n}, {overlap}, {gap}')
    - `gapReadNone: 'No plans in the last 90 days yet'`
  - Relaxed steps use `closetToday.funnel.relaxedSteps` if present, else the step key.
- **A10. Docs and fixtures.**
  - `docs/design-system.md` gains the grouped verdict-panel variant: several disclosures in one
    bordered group, each with an `--ok` or `--warn` bar that repeats the words.
  - The Vitest and e2e fixtures are written from `FitCheckOut` as the backend builds it: equal low
    and high, a decimal-string price, machine `top_stage.rule`, and nulls where the schema allows
    them. All content is synthetic.

## Finish review

The reviews:
- **Task reviews (Sonnet):** Task 1 was clean with 7 minors; six were fixed in `4cadbb0b`, and the seventh (panels shut after a failed re-check) is accepted.
- **Opus whole-branch review:** "ready with fixes".
- **`/code-review high`:** 2 important findings and 6 nits.
- **Gemini final:** skipped, quota (exit 5).

The finish findings were fixed in `9b5dfb0a`. Task 2's focus-ring state found an inset ring that did not paint; `FIT_HEAD_BTN` now uses `focus-ring`.

| # | Finding (source) | Severity | Disposition |
|---|---|---|---|
| 1 | Production CSP `img-src` blocks the store's photo, leaving an empty thumbnail (code-review) | Important | accepted: the thumbnail draws the piece colour, with no remote `<img>`; a served thumbnail is follow-up #1136 |
| 2 | The `border-l-transparent` base can beat the ok and warn bar colours (code-review) | Important | accepted: one side-colour class per row (`FIT_ROW_NONE`) |
| 3 | Try again unmounts itself, so focus drops to the body (Opus, code-review) | Important | accepted: focus moves to the link field first |
| 4 | "Fits N" with an ok bar while an occasion has no outfits (code-review) | Nit | accepted: counts occasions with outfits; otherwise neutral "Suits N occasions, but nothing to wear it with yet" |
| 5 | A blank gap summary when no match fills (code-review) | Nit | accepted |
| 6 | Read summary wording; a null title (code-review) | Nit | accepted |
| 7 | `<h3>` inside a `<span>` (Opus, code-review) | Minor | accepted |
| 8 | No `maxLength` (code-review) | Nit | accepted: 2000, the server's cap |
| 9 | The no_photo fixture wording differs from the backend (Opus) | Minor | accepted: exact backend text |
| 10 | Mode order differs from the mockup (Opus) | Minor | accepted: closet, photo, link |
| 11 | A 429 on a new link clears the old answer, against screen 10 (Opus) | Minor | kept as a deviation: the old answer belongs to another link; a chip re-check still restores it |
| 12 | The backend's messages say "colour" (Opus) | Minor | out of scope (no backend change in #844): follow-up #1136 |
| 13 | Dead `answer.price` branch; weak unmount test; a duplicated e2e URL; "inset" in the design-system wording (Opus) | Minor | accepted |
| 14 | Screenshots: Try again butted against the busy message (screenshot pass) | Minor | accepted: the alert is a wrapping flex row with a gap (`f2df7a8b`) |
| 15 | Screenshots: "Most often cut by: fits Office" read wrong (screenshot pass) | Minor | accepted: the Insights page's own `cutMost` wording, `“fits Office” cut the most: about 4 pieces a plan.` |

Screenshots: `scratchpad/lane-i-844-shots/` (session scratch, not committed). Five states (link
empty, read shut, read open, no_photo, busy) at 390 and 1280, dark and light. They match direction
A apart from the deliberate changes above: the mode order, the colour thumbnail and the cut wording.
