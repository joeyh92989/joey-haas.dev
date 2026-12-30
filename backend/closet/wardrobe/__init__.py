"""The Closet's wardrobe: garments, photos, the laundry, the profile and the tag jobs.

The package (#1114): `closet/routes.py` composes the route modules (`listing`,
`laundry`, `garments`, `photos`, `profile`, `tagging`, `cutout_jobs`) in the original
registration order and owns `install(app, deps)`; the helper layers are `base`,
`schemas`, `deps`, `validation`, `wash`, `uploads`, `garment_fields`, `garment_out`,
`profile_rules` and `tag_queue`. Each module opens with what it owns. What follows is
the whole feature, unchanged by the split.

- **Upload is decoupled from tagging.** `POST /api/closet/garments/photos`
  takes several photos, makes each a 400px WebP (`closet/images.py`, one at
  a time so a decoded 12 MP HEIC never sits beside eleven others), and
  creates one `untagged` garment per photo. No model is called; the tag
  queue (`closet/tag.py`, the routes below) fills the details later.
- **A hand save is final for every field it set.** PATCH sets
  `tag_source = manual`, which takes the garment out of the first-time tag
  queue for good, and moves an `untagged` garment to `active` unless the save
  names another status. Only the fill queue (below) may later write its empty
  warmth or formality, never a field already set.
- **Photos are served apart.** `GET /api/closet/garments/{id}/image` reads
  `garment_images` alone, with `Cache-Control: private, max-age=86400` and
  an ETag from the garment's `updated_at`, answering 304 to a matching
  `If-None-Match`. No list query loads the bytes.
- **A photo can be added later.** `POST /garments/{id}/photo` adds or
  replaces one garment's photo (800px) and moves `updated_at`, so the image
  URL changes; nothing else about the garment moves. `POST` and `PATCH`
  `/garments/{id}/product` attach a store product from a pasted link
  (`closet/product.py`; `intake/README.md`).
- **The profile is one row** (`closet_profile`, `id = 1`). GET answers the
  defaults before it is first saved; PATCH validates every field it is
  given and writes the row. PATCH rather than PUT because the API's CORS
  policy (`main.py`) also allows PUT (#638); PATCH stays the convention here.
- **Tagging is a queue.** `untagged`, `tag_source IS NULL`, fewer than
  `closet.tag.MAX_ATTEMPTS` failed answers, with a photo, oldest first.
  `POST /api/closet/tag` (the page's button) tags one batch;
  `POST /api/closet/jobs/tag` (nightly) tags batches until the profile's
  `tag_budget` calls are spent, a model error, or the queue is empty, and
  writes `closet_settings["tag.last_run"]`. A write lands only while the
  garment is still untouched (`tag_source IS NULL`), so a hand save made
  during the model call wins. An answer that cannot be used for a batch of
  several strikes nobody: its photos are retried one at a time, and only a
  single photo's unusable answer counts a strike. A quota or overload error
  never does, since it says nothing about the photos; a missing model key
  fails the run without a call.
- **A formality re-tag follows the first-time queue** (#548), in the nightly
  job only (Tag now never takes it). Once nothing is untagged, the same
  call and budget re-tag `tag_source = model` pieces
  whose `tag_scale` is below `closet.tag.SCALE_VERSION` (`active` or
  `packed`, with a photo, oldest first). A batch is all first-time or all
  re-tag. A re-tag writes `formality`, `graphic` (only when the answer is a
  real boolean) and `tag_scale` only, guarded by
  `tag_source = model AND tag_scale < SCALE_VERSION`, so a hand save wins and
  `updated_at` (the photo's ETag) does not move. A formality the model gave
  unusably leaves the old value and still marks the piece as done. Strikes
  count the same way. `tag.last_run` adds `retagged` and `retag_remaining`.
- **A fill queue sits between them** (#549), in the nightly job only. Once
  nothing is untagged, `tag_source = manual` pieces (`active` or `packed`,
  with a photo, strikes left) missing warmth or formality, or a `top` whose
  `graphic` is NULL (#550), are asked for just those fields. The write is
  `COALESCE(existing, new)` per field, guarded by `tag_source = manual AND`
  the same blank test, so a field set by hand wins; `tag_source`, status,
  colours, name and `updated_at` never move, and `tag_scale` is set only
  when the formality was written. A piece still blank after a fill takes a
  strike. Order: first-time, fill, re-tag;
  `tag.last_run` adds `filled` and `fill_remaining`.

- **Cutouts are made on the runner** (#851). `cutout_jobs.py` holds the four job
  routes under `/api/closet/jobs/cutouts` (all in `JOB_ROUTES`): `pending` (garments
  with a photo and `cutout_state = none`, oldest first, each with the photo's md5
  and the garment's `category`, which the script's gate reads),
  `{id}/photo` (the stored bytes, `no-store`, only while `none`, else 409),
  `POST {id}?photo=<md5>&result=ready|rejected` and
  `summary` (`closet_settings["cutout.last_run"]`, read by `/status`). A `ready`
  body must be a WebP with alpha, the photo's width and height, at most 2 MB, with
  the state still `none` and the md5 current (else 409 or 422); it moves
  `updated_at`. `rejected` stays rejected until the photo is replaced; it keeps
  the cutout when the result carries one (it only failed the gate). Nothing here
  serves a cutout: `?variant=cutout` (ready only) and `?variant=preview` (any
  state that holds one) do.

Admin only, at the router. The check is a router dependency, which FastAPI
solves after it has parsed a multipart body, so a signed-out upload is
still a 401 but its photos are read (and spooled) first; nothing is
decoded or written. Its own lock, shared with nothing: the tag job writes only
garment rows, and one tagging run at a time (a second is a 409).
Spec and plan: docs/planning/2026-11-09-outfit-design.md.
"""
