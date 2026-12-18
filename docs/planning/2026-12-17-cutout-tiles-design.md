---
type: plan
status: done
issue: 852
epic: 816
pr: 1251
kind: UI + feature (backend image URL, frontend tiles and boards)
mode: auto
---

# Closet cutouts: show cutouts in tiles and boards (#852)

Story 4 of epic #816. Design: `2026-12-10-closet-cutouts-design.md` (D2, D4). Storage and serving: #850. Job: #851
(`2026-12-17-cutout-nightly-job-design.md`). Verdict (Joey, 2026-12-17, #849): u2net, a light chip behind dark garments
in the dark theme.

Gemini plan gate: skipped, quota exhausted until 2026-12-21; owed in `~/.claude/docs/planning/gemini-owed.md`.

## Problem

Cutouts exist (served by `?variant=cutout`) but nothing shows them. A transparent garment needs a ground, and a dark
garment on the dark theme's tile (`--sunken` `#232322`) nearly disappears.

## Mockup and direction (sdlc-design, auto: my call)

Mockups (gitignored, synthetic shapes only, no real photos): `docs/planning/mockups/2026-12-17-cutout-tiles/`, three
directions by the designer agent (fable): A inset chip, B paper tile, C rim light.

**Chosen: A, the inset chip** (`a-inset-chip.html`). Why: the tile keeps its dark edge so a grid of chipped cutouts and
stored photos stays calm; the same rule serves tile and board; it is exactly Joey's "light chip" verdict. B turns the dark
grid into a checkerboard; C is the no-chip fallback and leaves black on dark low contrast.

Values (from the designer, accepted): chip tone `#e8e3da` as a new token `--cutout-chip` (dark theme `#e8e3da`; light
theme `var(--sunken)` so the chip is invisible there); inset 8px in the tile and full board, 2px in the small board;
radius 4px; no shadow; 6% padding round the garment; `object-contain`. A cutout of a not-dark garment, and every cutout
in the light theme, sits directly on the tile ground (`bg-muted` / the piece ground) with `object-contain`. A piece
with no ready cutout keeps today's look (`object-cover` photo). Switch on the garment page: one "Cutout" chip toggle
(`Button variant="chip"`, `aria-pressed`) with a status line, per state: `none` disabled ("No cutout yet. The nightly job
makes one."), `ready` on, `off` off, `rejected` "The cutout did not pass the quality check" and can be turned on.

**Chip decision (my call):** a garment is dark when the luma of its `primary_hex` (Pillow-`L` style gamma luma,
0.299R+0.587G+0.114B over 255) is under 0.25, one constant in `lib/closet.js`. The designer proposed a server-stored
`cutout_luma` from the cutout pixels (more exact for striped pieces); that needs a migration and a job change, and the
Watching lane is also adding migrations. Deferred to a follow-up; `primary_hex` is in every payload already. The
follow-up is noted in the PR.

**Visibility (Joey: never widen):** the cutout is served by the same admin-gated image route as the photo, and the
`image` URL changes only for garments the admin already sees. No public payload carries it (the public snapshot has no
photos; a test pins the snapshot is unchanged).

## Solution

The server decides, once, which rendition a payload points at: where it builds a garment's `image` URL it adds
`variant=cutout` when `cutout_state = ready` (the `?v=` version already moves when the cutout is made or switched, so
caches follow). All consumers already call `imageUrl(garment, {size})` (`frontend/src/lib/closet.js:157`), so thumbs and
full size work unchanged. The client learns a piece is a cutout from a new helper `isCutout(piece)` (the URL carries
`variant=cutout`) and picks the classes; no new field is needed on the many payloads (`TileOut`, trip pieces, looks,
fit-check). `GarmentOut` additionally gains `cutout_state` for the garment page switch.

```mermaid
flowchart LR
  A[garment_images.cutout_state] -->|ready| B[_image_url adds variant=cutout]
  B --> C[GarmentOut.image, TileOut.image, trips, looks, fitcheck]
  C --> D[imageUrl + isCutout]
  D --> E[tile / board / swatch classes: chip when dark in dark theme]
```

## Tasks (one implementer at a time; backend then frontend)

1. **Backend (Sonnet).** Files: `backend/closet/wardrobe/garment_out.py` (`_image_url`, `garment_out`, `one_out`,
   `garment_has_image`), `backend/closet/wardrobe/listing.py`, `backend/closet/today/reading.py`, `plans.py`, `facts.py`,
   `backend/closet/trips_routes.py`, `looks_routes.py`, `fitcheck_routes.py` (wherever an `image` URL is built; grep
   `_image_url`), `backend/closet/schemas.py` (`GarmentOut.cutout_state`), tests (new `backend/tests/test_closet_cutout_urls.py`
   plus fixing pins). Add one helper that returns the ready-cutout id set for a batch of garment ids, queried alongside the
   existing has-image query (no N+1; the cutout bytes stay deferred). Acceptance: a ready cutout's payloads carry
   `?variant=cutout&v=...`, `none/off/rejected` keep the plain URL, `GarmentOut.cutout_state` is present, the public
   snapshot is unchanged, the full closet test files pass.
2. **Frontend (Sonnet).** Files: `frontend/src/styles/tokens.css` (`--cutout-chip`, both themes; print tokens if the sync
   script requires), `frontend/src/components/closetClasses.js` (chip and cutout classes), `lib/closet.js` (`isCutout`,
   `isDarkGarment`, constant), `GarmentTile.jsx`, `GarmentTable.jsx`, `OutfitBoard.jsx`, `OutfitRows.jsx`,
   `OutfitSwatches.jsx`, `GarmentForm.jsx` / `AdminGarment.jsx` (the switch via `PUT /api/closet/garments/{id}/cutout`,
   updating the shared list cache), tests (unit for the helpers and classes, component tests per state, an e2e closet mock
   adds a cutout piece), copy in `lib/adminCopy.js`. Acceptance: tiles and boards use `object-contain` + padding for
   cutouts, chip only for dark garments in the dark theme, photos unchanged, switch works in all four states, contrast and
   44px target rules from `frontend/CLAUDE.md` hold, `npm test` and the closet e2e pass, `frontend/changelog.md` gets
   the entry.
3. `python3 scripts/docs-index.py write`.

## Ship notes

No migration. Needs #851 merged for real data; until the first nightly produces cutouts nothing changes on screen.
Visual baselines cover public pages only; the closet review shots (`E2E_SHOT_DIR`) are run by hand for the PR.

## Smoke check

None new: closet routes are admin-only (smoke pins 401).
