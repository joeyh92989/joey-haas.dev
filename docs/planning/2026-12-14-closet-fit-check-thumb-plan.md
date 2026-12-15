---
type: plan
status: done
issue: 1136
pr: 1142
epic: 812
kind: feature (admin route field + UI)
mode: auto
---

# Closet fit check: show the product photo, American wording (#1136, epic #812)

Follows #844 (PR #1138), whose finish review found that the policy's `img-src`
(report-only today; `render.yaml` sets it in the Content-Security-Policy-Report-Only header,
and the enforced header only sets `frame-ancestors`) allows `data:` but not store hosts, so a
store's `image_url` would not load. The answer therefore draws the piece's colour where
the photo should be.

## Problem

While shopping, the owner checks a link, but the answer cannot show the product photo. The route
already fetches and decodes that photo for the tag call, so it can hand a small copy back. Separately,
the route's messages say "colour", while `docs/voice.md` asks for American spelling on screen.

## Scope

In:
- `FitCheckOut.photo`: a small `data:` URL of the photo that was read.
- Match this draws it.
- "colour" becomes "color" in every message a user sees from the route and the resolver: the
  no_photo reasons, the 422, and the resolver's "No colour listed" title. Code names, keys and
  field names stay as they are (`colour`, `colours`).

Out:
- The CSP and `render.yaml`. They are never touched: widening `img-src` is a production setting
  change.
- A stored or cached image, or a new image route.

## Solution

```mermaid
flowchart LR
  F[fetch_image] --> T[make_thumbnail: WebP, 400px long edge]
  T --> M[tag call]
  T --> P[resize_webp to 240px, at most 24 KB]
  P --> D["photo: data:image/webp;base64,..."]
  D --> UI[ClosetFitCheck thumbnail img, data: is allowed by img-src]
```

- **Size rule (my call, per the coordinator's "it must stay small").** The photo is the
  thumbnail the route already made, shrunk again with `closet_images.resize_webp(webp, 240)`:
  `FIT_PHOTO_EDGE = 240` px on the long edge, sharp at up to 3x DPR for the 56x70 / 72x90 CSS px tile. It is sent only
  when the WebP is at most `FIT_PHOTO_MAX_BYTES = 24_000`, about 32 KB as base64; above that,
  `photo` is null and the size is logged. The full image is never sent.
- **When.** `photo` is set whenever the decode succeeded: on `read`, and on `no_photo` when the
  tag call failed or was unusable after a good decode, so the owner sees what was read. It is
  null on `refused` and on fetch or decode failures. The shrink runs under the existing `_DECODE`
  semaphore in `asyncio.to_thread`.
- **UI.** The product thumbnail is `<img src={photo} alt="">`, decorative because the title is
  next to it. With no photo it falls back to the colour swatch from #844. Other chips have no
  photo: only the checked colour was fetched.

## Decisions and tradeoffs

- **data: URL rather than an API image route.** It needs no new route, no auth on an image GET
  and no cache, and it is gone with the answer. It costs about 32 KB per answer at most, which is
  fine for a single-owner admin call.
- **240px / 24 KB.** Big enough for the tile at 3x DPR (56x70 / 72x90 CSS px), small enough that a JSON body stays light. A
  photo that does not compress under the cap is dropped, never sent bigger.
- **"No colour listed" becomes "No color listed".** The resolver's title is shared with intake's
  link check, where it is user-facing too, so the change helps both. `fitCheck.js`'s mapping of
  the old string's mapping is first dropped in Task 2, then kept as a one-line fallback (see
  Ship notes).

## Sources

- `backend/closet_fitcheck_routes.py`: `tag()`, `NO_PHOTO`, the 422.
- `backend/closet_images.py`: `make_thumbnail` (400px WebP) and `resize_webp`.
- `render.yaml` `img-src`, which allows `data:`.
- `docs/voice.md`: American spelling.
- `frontend/src/components/ClosetFitCheck.jsx`, from #1138.

## Second opinion

Gemini plan gate: **skipped (quota)**, until about 01:36Z. Recorded per the coordinator.

Gemini final gate (B-tier: 5+ code files), model gemini-4-neon-high, conversation e5eb6663-8a65-4749-b8f4-7d19932ca3c8. Verdict: fix first.

| Finding | Severity | Disposition |
|---|---|---|
| `resize_webp` errors uncaught, would 500 the answer | Important | accepted: `_shrink()` falls back to `photo: null`, with a test |
| Wording sweep inconsistent (`closet_product.py`, `link_import.py`) | Important | accepted: intake choice messages and size refusal now American, pinned |
| No backend test pins "No color listed" or the colour refusal | Important | accepted: resolver test and exact detail added |
| No frontend test for `no_photo` with a photo | Important | accepted: test added |
| 160px too small for the 56x70 / 72x90 tile at 2-3x | Important | accepted: `FIT_PHOTO_EDGE` is 240 |
| Frontend deploys before backend; dropping the old-string mapping regresses briefly | Minor | accepted: mapping kept, drop after backend deploy |
| `REFUSED` fixture lacks `photo: null` | Minor | accepted |
| e2e does not assert the thumbnail renders | Minor | noted: e2e not run locally; unit tests cover the `<img>` |
| Photo tests loose (48 KB bound, host-only log, resize off-loop) | Minor | partly accepted (exact 240x180 size); rest noted |
| CSP is report-only, not enforced | Minor | accepted: comments and docs now say report-only; `render.yaml` untouched |

## Smoke check

None. The route's 401 is already pinned, and no title, header or route changes.

## Tasks

### Task 1: backend `photo` and wording

Files: `backend/closet_fitcheck_routes.py`, `backend/closet_fitcheck_schemas.py`
(`photo: str | None`, required like `overlap` and `gap`), `backend/closet_resolver.py`
("No color listed"), `backend/tests/test_closet_fitcheck.py`, `backend/tests/test_closet_product.py`
(the title string), and `backend/CLAUDE.md` (the Fit check bullet).

Acceptance:
- `read` carries `photo` starting `data:image/webp;base64,`. The decoded bytes are a WebP whose
  long edge is at most 240 and whose length is at most 24,000.
- A `no_photo` after a failed tag carries the photo. A fetch or decode failure, `refused`, and a
  colour with no image carry `photo: null`.
- A photo whose shrunk WebP exceeds the cap (monkeypatch the cap low) is null.
- The messages read "this link lists no color", "this color has no picture", "That color is not
  one this link offers" and "No color listed". Every test that pins them is updated.
- The no-transaction probe still passes, because the shrink sits inside the slow part before the
  closet read. The gates are ruff, pyright 0, and the closet, intake and probe tests.

### Task 2: frontend thumbnail (after #1138 is on main)

Files: `frontend/src/components/ClosetFitCheck.jsx` and its test, `src/lib/fitCheck.js` (keep a one-line
fallback mapping "No colour listed" to "No color listed"), `src/testing/fitCheckFixture.js` (a small `photo` data URL on
READ and the new wording), and `e2e/closet-mocks.js` and `e2e/admin-closet.spec.js` if they pin
the wording.

Acceptance:
- With `photo` set, the thumbnail is an `<img>` with `alt=""` and that `src`. With it null, the
  swatch shows, as in #844. There is still never an `<img>` from `colours[].image_url`.
- The frontend gates (npm test, lint, typecheck, format, knip, build) and the link e2e tests pass.

## Ship notes

No migration. The API change is additive (a new field). The backend may deploy before or after
the frontend.

`frontend/src/lib/fitCheck.js` maps the old "No colour listed" string to "No color listed" because the
static frontend deploys before the backend. Drop that line (and its test) after the backend deploy.
