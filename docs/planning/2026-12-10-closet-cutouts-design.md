---
type: design
status: planned
kind: architectural (new batch pipeline, new dependency off the web service) + UI
mode: gated
---

# Closet photo background cleanup (epic #816, spike #817)

Decisions from spike #817's desk research. The measured part of the spike (quality, time
and memory on real photos, and how cutouts look on both themes) is story 1, per the
planning call on 2026-12-10: prototypes become the epic's first build story. Line numbers
are from `main` at `ef17ed80`. The repo is public: **no garment photo, benchmark output or
screenshot of the closet is committed**; benchmark artefacts stay local or in a private
workflow artefact.

## What exists

- One photo per garment in `garment_images.webp` (bytea, `models.py:1083-1094`): WebP q80,
  800px long edge, **flattened onto white**. The original is not kept. The 400px thumb is
  made per request (`resize_webp`); the ETag is `updated_at` (+`-thumb`), `private,
  max-age=86400`.
- Pillow 13 + pillow-heif; no numpy, onnxruntime or torch. The API is Render free: 512 MB,
  0.1 CPU. `closet_images.py` already processes one photo at a time because of that.
- Tiles use `object-cover` on `bg-muted`; outfit boards use `object-contain` on a
  colour-family ground (`closetClasses.js:143-160`). Surfaces: light `#fcfbf9`, dark
  `#5a5a59`.
- The nightly workflow (`.github/workflows/nightly.yml`) calls job routes with `JOB_TOKEN`
  and already runs heavy work on the runner (the store walk).

## Options considered

| Option | For | Against |
|---|---|---|
| On Render (rembg in the API) | immediate on upload | 512 MB / 0.1 CPU; model + onnxruntime likely OOM or take minutes; bloats the deploy |
| In the browser (imgly, transformers.js) | no server cost, instant | imgly is AGPL; RMBG weights are non-commercial; tens to hundreds of MB downloaded on a phone |
| **GitHub Actions batch (rembg)** | 4 vCPU / 16 GB on a public repo; MIT code; follows the store-walk precedent | cutouts land the next night, not on upload |
| Paid API (Photoroom, ~$0.02/image) | best quality likely, no ops | photos leave for a third party; retention terms unread |

remove.bg is out: its self-serve API is being folded into another product (secondary
sources; not confirmed from a primary one).

## Decisions

### D1. Cutouts run as a nightly batch on the GitHub runner, not on Render

A `closet-cutouts` nightly step (and a manual dispatch) asks the API for garments without a
cutout, fetches each stored photo, cuts it out with rembg on the runner and posts the
result back. Up to a cap per run (default 25), so the first nights drain the existing
closet without a separate backfill. The web service gains no dependency. The model is
chosen in story 1 among models whose **weights** licence allows this use (checked, not
assumed); Photoroom is the fallback only if no free model passes, and only after Joey
reads its retention terms.

Cost: a new photo shows its original until the next night. Accepted: outfit boards are
glanced at daily, not seconds after intake.

### D2. The original stays; the cutout is a second rendition with a per-garment switch

`garment_images.cutout bytea NULL` (WebP with alpha, 800px) and
`garment_images.cutout_state` (`none | ready | rejected | off`). Served as
`?variant=cutout` (thumb too) with the variant in the ETag; tiles ask for the cutout only
when `ready`. A replaced photo clears the cutout. Additive migration.

### D3. A cheap automatic quality gate, then the owner's switch

The job rejects a cutout whose foreground is under 5% or over 95% of the frame, or splits
into many disconnected parts; rejected pieces keep their photo. On the garment page the
owner can turn a cutout off (or back on). Thresholds are set in story 1 from the
benchmark.

### D4. Rendering: `object-contain` on a neutral ground, checked on both themes

Cutout tiles and board pieces use `object-contain` with padding on a ground that keeps dark
garments readable on `#5a5a59` (a soft drop shadow or a lighter inner ground, picked in
story 1 from screenshots of both themes). Photos without a cutout keep today's look.

## Stories (sub-issues of #816, in build order)

1. **Closet cutouts: benchmark models on real photos** (prototype; `needs-joey` for the
   verdict) — 2-3 rembg models (licence-checked) on the runner against 20 stored photos,
   plus Photoroom only if Joey approves sending photos; time, peak memory, edge quality;
   both-theme renders of the winners; thresholds for D3. Nothing committed but a results
   table without photos. Files the model choice into stories 3-4.
2. **Closet cutouts: cutout storage and serving** — migration, `variant=cutout`, ETag,
   cutout cleared on photo replace, owner on/off route. Can run beside 1.
3. **Closet cutouts: nightly cutout job** — job routes in `JOB_ROUTES` (list pending, post
   cutout), `backend/scripts/cutouts.py` on the runner, the nightly step with a cap and a
   `catalogue_runs` row for `/admin/jobs`. Waits on 1 and 2.
4. **Closet cutouts: show cutouts in tiles and boards** — D4 styling, the garment page
   switch, visual baselines. Changelog entry. Waits on 2 (and 3 for real data).

## Ship notes

One additive migration (story 2). Story 3 adds a workflow step using the existing
`JOB_TOKEN`: no secret changes. If Photoroom is chosen, its API key is a new secret: an
always-stop for Joey.

## Smoke check

None: admin-only routes and job routes (job routes already 401 without the token).
