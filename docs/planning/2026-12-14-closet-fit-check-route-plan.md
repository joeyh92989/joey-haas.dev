---
type: plan
status: done
issue: 842
epic: 812
kind: feature (admin read route)
mode: auto
pr: 1126
---

# Closet fit check: fit-check route (#842, epic #812)

Design: [`2026-12-10-closet-fit-check-design.md`](2026-12-10-closet-fit-check-design.md)
D1, D2 (first bullet, "Fits"), D3, D5. Builds on #841 (Match this releases its transaction).
Overlap and gap are #843; the Match this tab is #844.

## Problem

The owner has a product link, not a photo, when shopping. Nothing answers "does this go
with what I own" from a link.

## Scope

In:

- `backend/closet_fitcheck_routes.py`: a router factory
  `create_closet_fitcheck_router(factory, provider_factory=None, today=owner_today)`
  (prefix `/api/closet`, `require_admin`), mounted in `backend/main.py` beside the other
  closet routers with the same `build_provider` lambda.
- `backend/closet_fitcheck_schemas.py`: the request and response models (reusing
  `closet_schemas.TileOut` and `ProductColourOut`).
- `POST /api/closet/fit-check {url, colour?}`.
- Tests: `backend/tests/test_closet_fitcheck.py`, plus one probe in
  `backend/tests/test_no_transaction_across_slow_calls.py`.
- `backend/CLAUDE.md`: the fetch-guard line reworded (D3) and a Closet bullet for the route.
- `scripts/smoke.sh`: `POST /api/closet/fit-check` unauthenticated is 401.

Out: overlap and gap (#843), any UI (#844), the changelog entry (#844 ships the visible
feature), any write, a rate limit (D5).

**Hard rule for this run: `backend/closet_today_routes.py` is not edited.** Another lane
is changing it. `make_plan` is a closure inside `create_closet_today_router`, so it cannot
be called from outside; the new module builds the rule-only plan from that file's
module-level helpers, imported as they are: `load_pieces`, `feedback_in_force`,
`_transient`, `_outfit_out`, `TRANSIENT_ID`. Rule picks only need `closet.Request`,
`closet.candidates`, `closet.slot_pool` and `closet.template`, all in `closet.py`.

## Solution

```mermaid
sequenceDiagram
  participant C as Client
  participant R as fit-check route
  participant S as Store (closet_resolver guard)
  participant I as Image (seed_image guard)
  participant M as Tag model
  participant DB
  C->>R: POST {url, colour?}
  R->>R: build provider; 503 if none or it raises
  R->>DB: release_transaction (nothing read yet)
  R->>S: resolve(url)
  S-->>R: product or refusal
  R->>I: fetch_image(colour.image_url)
  R->>M: closet_tag (1 photo)
  R->>DB: read profile, pieces, standing feedback
  R->>R: per occasion: candidates + slot_pool + template
  R-->>C: state, product, piece, fits
```

### Answer

`state` is one of:

| state | when | carries |
|---|---|---|
| `read` | product read, photo tagged | product, `piece`, `weather`, `fits` |
| `refused` | the resolver returned no product | `url` (the resolver's normalised link, as `ProductPreviewOut`), `message` (resolver sentence, intake tail cut as `closet_product._reason` does) |
| `no_photo` | the chosen colour has no image, the fetch or decode failed, the tag call failed or was unusable, or the tag left warmth or formality null (D1: never guess) | product, `colour` (the chosen id), `message` ("Could not read the photo: ..."; an `LLMError` worded by `recommendations_routes._failure_note`, a `TagBatchError` as a plain sentence as `/match` does, never a raw exception string), no piece, no fits |

All three are 200: none is the owner's error. 422 for a body that fails validation (url
stripped, then empty or over 2000 chars; `colour` bounded 1..200 chars) and for a
`colour` that is not one of the product's colours (checked with `is not None`).
503 before any network call when `provider_factory` is None ("No model is configured")
**or `provider_factory()` raises `LLMError`** (production always passes a lambda; a
missing key raises at build, so the provider is built first and the error worded by
`_failure_note`).

Body:

```
{
  state, message,
  url,                                   # always the resolver's normalised link
  title, brand, currency,                # null when refused
  colours: [ProductColourOut],           # [] when refused
  colour: external_id | null,            # the colour judged
  piece: {name, category, subtype, primary_color, color_name, primary_hex,
          secondary_hex, pattern, material, warmth, formality, graphic,
          seasons} | null,
  weather: {low, high, sentence} | null, # the typed read used
  fits: [{occasion, pairs: [{slot, count, relaxed: [step]}],
          outfits: [{garments: [TileOut], reason, ranked_by}]}]
  # reason is "Built around the <name>." (closet.fixed_reason says "from your
  # photo" for any transient piece; wrong for a link, so it is overridden here)
}
```

### Rules

- **Colour:** `colour` is a colour's `external_id`. Absent: the first colour (store
  order) that has an image, else the first colour. A colour id not offered is 422.
- **Photo:** `fetch_image(image_url)` (the seed_image guard: https, public addresses,
  hand-followed redirects, byte cap), then `closet_images.make_thumbnail` in a thread
  (the 400px WebP Match this sends). Tagged with `closet_tag.build_prompt(1)`,
  `TAG_SCHEMA`, `closet_tag.validate(payload, 1)` as `/match` does.
- **Store colour wins (D1):** the transient piece is `_transient(attributes)` with
  `dataclasses.replace`: `name` = the product title; `color_name` = the store's colour
  name; `primary_color` = `closet_colors.colour_family(store name)` when it maps, else the
  model's (no Check step exists here to ask, and the model saw that colour's photo).
  Hexes stay the model's: the store gives none.
- **Occasions (D2):** the profile's `weekly_occasions` counted, most frequent first, ties
  in week order; kept when `closet.fits_occasion(piece, occasion)`; at most 3. None kept:
  `fits` is `[]` and `message` says its formality fits none of the usual occasions.
- **Weather (D2):** a typed read in the middle of the piece's warmth band, `low == high ==
  BAND_MIDDLE[warmth]` with `BAND_MIDDLE = {1: 85, 2: 74, 3: 61, 4: 47, 5: 30}` (each inside
  `closet.warmth_for`'s band, asserted by a test). Warmth and formality are never null
  here: a tag that leaves either null is `no_photo`. Dry,
  `typed=True, forecast=False`. Every slot's target is then the piece's warmth (the mid
  under a coat excepted, as the picker does).
- **A neutral day, not today's state (my call):** the question is "does it go with what I
  own", so today's noise is left out: pieces in the hamper count
  (`[dataclasses.replace(p, in_hamper=False) for p in pieces]`, explicit and
  derived-dirty alike), the repeat rule is off (`repeat_top_days=0`), no recent-outfit
  keys, and only standing feedback is excluded: one read of the active
  `never_for_occasion` rows (`garment_id`, `occasion`), filtered per occasion in Python,
  not `feedback_in_force` per occasion (it also returns the day's turn-downs). Day = `today()`
  (its month only feeds the season score). Bike off.
- **Pairs with N (D2):** for each core slot other than the piece's own, the final pool of
  `closet.slot_pool(pieces, slot, request, read, skip=TRANSIENT_ID)` (the uncapped pool,
  not the 12 candidates), with the relax steps it took. Never a product of pool sizes.
- **Sample outfits:** `closet.template(candidates(...), set())`, up to 3, shaped with
  `_outfit_out` (the transient tile has no image; the product's image is in `colours`).
  When any other core slot pairs with 0, `outfits` is `[]`: `template` would otherwise
  return the unowned piece alone or an outfit missing a core slot. Any outfit lacking
  one of the core slots is dropped as well.
- **Transactions (D3):** nothing is read before the network; `release_transaction` is
  called before `resolve` anyway, so a future read above it is still released. The closet
  is read after the tag call, and the route ends with `session.commit()` (empty).
- **Writes nothing.** A test counts garments, products, intake entries and plans before
  and after.

## Decisions and tradeoffs

- **Own module, not `/match` (binding for this run):** see the hard rule. Cost: the
  rule-only plan is assembled here rather than through `make_plan`; the assembly is a few
  calls into `closet.py`, and `closet.RULES` stays the one rule table, so the counts
  cannot drift from the picker.
- **States as 200s:** a refused store or an unreadable photo is an answer the page shows,
  the same as `ProductPreviewOut.state`; errors stay for bad input and no model.
- **Default colour:** answering with a default saves the client a round trip when a
  product has one colour; with several, the page (#844) shows chips from `colours` and
  posts again with `colour`. Cost: a second tag call when the owner switches.
- **The neutral day:** hamper, repeat and day feedback describe this week, not the
  closet; a buy decision judged on them would change with laundry day. What-if keeps them
  because it asks about one date; this route does not.

## Sources

- `backend/closet_today_routes.py` `/match` (3141-3185), `make_plan` (1051-1227),
  `_transient` (549), `load_pieces` (568), `feedback_in_force` (706), `_outfit_out` (827).
- `backend/closet_product.py` `preview` and `_reason` (the refused-link answer).
- `backend/closet.py` `RULES`, `slot_pool`, `candidates`, `template`, `warmth_for`,
  `fits_occasion`.
- `backend/CLAUDE.md` "Slow external calls hold no transaction (#645)" and the Closet
  fetch-guard bullet.
- `backend/tests/test_closet_product.py` (recorded resolver fixtures, faked network).

## Open questions

None blocking. The default-colour and neutral-day calls are mine (auto) and listed above.

## Smoke check

`scripts/smoke.sh` gains `POST /api/closet/fit-check unauthenticated` → 401. The PR names
it; it shows only on the deploy after merge.

## Tasks

Each task: TDD, `ruff format`, `ruff check`, `pyright` clean on touched files, the task's
tests green, one commit. Synthetic garments and the recorded fixtures only (public repo).

### Task 1: route, states and the transaction probe

Files: `backend/closet_fitcheck_routes.py`, `backend/closet_fitcheck_schemas.py`,
`backend/main.py`, `backend/intake/seed_image.py`, `backend/tests/test_closet_fitcheck.py`,
`backend/tests/test_no_transaction_across_slow_calls.py`, and the seed_image test file
(wherever its tests live).

Acceptance:
- Signed out: 401. No provider, and a `provider_factory` raising `LLMError`: 503, and
  `resolve` was never called.
- `url` of spaces: 422; `colour: ""`: 422.
- Refused link (fake resolver refusal): 200 `state: refused`, the resolver's sentence
  without its "; the link is kept" tail, no fetch, no model call.
- `colour` not offered: 422. No `colour`: the first colour with an image is judged.
- No image on the colour, a fetch error (`ImageFetchError`), an undecodable image, an
  `LLMError`, a `TagBatchError`: each 200 `state: no_photo` with a message, `piece` and
  `fits` null/empty, `colour` set to the chosen id, messages free of raw exception text.
  A tag with warmth or formality null: `no_photo` too.
- `intake/seed_image.py` hardening (Gemini finding 2): `_fetch_with` also catches
  `httpx2.InvalidURL`, and a `urljoin` `ValueError` on a redirect, as `ImageFetchError`;
  a test with a malformed image URL and a malformed `Location` answers `no_photo`, not
  500. (File added to this task.)
- A tagged photo: `state: read` and `piece` carries the store's title as name, the store's
  colour name as `color_name`, `colour_family`'s family as `primary_color` (and the
  model's when the store name maps to none).
- Writes nothing (row counts unchanged).
- Probe: resolve, fetch and the tag call each run with no open transaction
  (`Recorder.check()` in each fake); the test asserts `state == "read"` and
  `len(rec.held_during_calls) == 3`, so a short-circuit cannot pass it.
- Network faked by monkeypatching `closet_fitcheck_routes.resolve` / `fetch_image`, store
  answers from the recorded fixtures read by the real parser (as
  `test_closet_product.py`).

### Task 2: the Fits block

Files: `backend/closet_fitcheck_routes.py`, `backend/closet_fitcheck_schemas.py`,
`backend/tests/test_closet_fitcheck.py`.

Acceptance:
- Occasions: most frequent weekly first, ties in week order, filtered by formality, at
  most 3; none fitting gives `fits: []` and a message.
- `BAND_MIDDLE[w]` maps back to `w` through `closet.warmth_for` for 1..5; `weather`
  echoes the typed read.
- Pairs: per other core slot the uncapped pool count (a test with more than 12 bottoms
  counts them all), relax steps reported; the piece's own slot is not listed; an outer
  or accessory piece lists all three core slots.
- Neutral day: a piece in the hamper (explicit stamp, and derived dirty from
  `wears_before_wash`), a top worn yesterday and a `not_today` turn-down still count; a
  `never_for_occasion` piece does not, for that occasion only.
- Outfits: up to 3 per occasion, each containing the transient tile in its slot and every
  core slot; `reason` does not say "photo"; a closet with no shoes gives `outfits: []`
  and `shoes` count 0.

### Task 3: docs and smoke

Files: `backend/CLAUDE.md`, `scripts/smoke.sh`.

Acceptance:
- The fetch-guard bullet says the guard is the shared address rule
  (`seed_image._public`), applied by `seed_image.fetch_image` for photos and by
  `closet_resolver`'s own `check_url` / `Fetcher` for product pages (D3).
- A Closet bullet for the fit check: route, states, neutral day, writes nothing, the
  release before the network, `closet_today_routes.py` untouched (helpers imported).
- `smoke.sh`: the 401 line beside the other closet checks.

## Ship notes

No migration. Admin-only, read-only. One new smoke line. No frontend change.

## Second opinion

Plan gate · Gemini (Antigravity `agy-call.sh plan`) · conversation `9c20accf-ca0c-481f-8227-a70a4b1eaf03`
· verdict **fix first** · exit 0, no denied actions. Each claim checked against the code.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | `provider_factory` is never None in production; a missing key raises at build, after the network | Important | accepted: provider built first, `LLMError` → 503, test added (`llm.py:1047`) |
| 2 | `seed_image._fetch_with` lets `httpx2.InvalidURL` / a `urljoin` `ValueError` escape (500) | Important | accepted: caught as `ImageFetchError` in Task 1, test added (`closet_resolver.py:678` already does it) |
| 3 | `feedback_in_force` returns the day's turn-downs too, and per occasion is 3 queries | Important | accepted: one read of `never_for_occasion` rows |
| 4 | `template` returns the unowned piece alone, or outfits missing a core slot | Important | accepted: `outfits: []` when a core slot pairs with 0; incomplete outfits dropped |
| 5 | The probe could pass without reaching fetch and tag | Important | accepted: asserts `state == "read"` and three checks |
| 6 | `no_photo` wording could leak raw exceptions; `colour` on `no_photo` unspecified | Important | accepted: `_failure_note`, plain sentence for `TagBatchError`, `colour` set |
| 7 | `fixed_reason` says "from your photo" for a link | Minor | accepted: reason overridden |
| 8 | Whitespace url, empty colour, url null on refused | Minor | accepted: strip and bound, echo the resolver's url |
| 9 | Hamper clear not explicit; derived dirty untested | Minor | accepted: stated, both tested |
| 10 | Null formality would fit every occasion; null warmth defaulted to 3 (D1 says never guess) | Minor | accepted: either null is `no_photo`; the warmth default dropped |

### Final review (B-tier: 7 code files)

Gemini final review: the first call was skipped (quota at 5%, exit 5); the coordinator ran it
after the PR opened. Verdict **fix first**, 8 findings. Rulings are the coordinator's; each claim
was checked against the code (httpx2 2.16.0 behaviour verified in the venv for #1).

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | URL parser / IDNA differential: both `check_url`s parse with `urlsplit` and resolve with CPython's IDNA 2003 (`straße` → `strasse`), while httpx2 connects to its own UTS-46 host (`xn--strae-oqa`); backslashes pass | Important | accepted: parse once with `httpx2.URL`, reject backslash and control characters before DNS, resolve `raw_host`, stream the parsed URL |
| 2 | Resolver hardening incomplete: `link_import` calls `normalise` unguarded, `source_for` / `name_from_link` / `item_ref` call `urlsplit` unguarded, `resolve_host` catches only `OSError`, `Fetcher.get`'s redirect join can raise | Important | accepted (a–d): each guarded; an invalid paste counts as not a link |
| 3 | No concurrency cap, full-size PNG/WebP decode can exhaust 512 MB, parallel model calls | Important | accepted: a shared decode semaphore (1), at most 2 fit checks in flight (429 "try again" past it), a pixel cap on remote images |
| 4 | DNS rebinding threat model shifted to third-party URLs; remote status codes and type checks echoed in `message` | Important | partial. Accepted: generic owner-facing wording (detail logged), seed_image's threat-model comment updated. Rejected: IP pinning. The endpoint is owner-only (401 otherwise), the response is only decoded as an image, and pinning needs a custom transport (SNI/Host) disproportionate to the risk; recorded as a known limit. |
| 5 | `parse_shopify_json` O(V²) `group.index` sort with uncapped variants; `_ld_offers` unbounded recursion | Important | accepted: `group.index` dropped, variants capped before sort and image lookup, `_ld_offers` depth limit |
| 6 | Tests passing with real bugs: named-colour test hit a 404; malformed-image test ignored the passed URL; the probe passes without `release_transaction` | Important | accepted: named colour served a JPEG and asserted `read` + "Blue"; the address is routed through the fake; the probe fails without the release; real-resolver tests for `https://a..b.com/products/x` and `import_links(["https://[bad"])` |
| 7 | `_public` admits multicast | Minor | accepted: multicast, reserved and unspecified refused, `ipv4_mapped` included |
| 8 | Exception class names in owner-facing messages; `backend/CLAUDE.md` overstates fetcher parity | Minor | accepted: class names logged, plain wording returned; the CLAUDE.md bullet corrected |

Fix commits: `79b9b059` (guards and resolver: 1, 2, 4 comment, 5, 7, 8 fetchers) and `1507b7ac` (route, tests, docs:
3, 4 wording, 6, 8 docs). Noted, not changed:
- the `refused` sentence about the owner's own pasted page (robots, "The store answered 404") is kept, because it is shared with intake and the product preview. Only the third-party photo path is mapped to fixed wording.
- the resolver's same-site and robots policy still reads hostnames with `urlsplit`. That is policy, not the address guard, which uses `raw_host`.
- a missing model is a 503 before a busy 429.

## Finish review

| Review | Verdict | Findings and disposition |
|---|---|---|
| Whole-branch (opus) | Ready with fixes | Important: a malformed `url` (`https://[bad`) raised in `closet_resolver.resolve`'s `normalise`, outside its `try`, so a 500 (fixed: `invalid` refusal, test through the real resolver). Minor: the decode-failure and no-colour wording, the `warmth or 3` default, a hedged fallback test (all fixed). |
| `/code-review high` | 2 important, 3 nits | The same `normalise` 500 (fixed). An image host that cannot be IDNA-encoded raised `UnicodeError` in `seed_image.resolve`, so a 500 (fixed: caught as `ImageFetchError`, test with the default resolver). Nits: a test that bypassed the real resolver (a real-resolver case added), and the same two wording nits (fixed). |
| Security (SSRF) | No finding beyond the two above | The pasted link goes only through `closet_resolver.resolve` (`check_url`, `Fetcher`: https, `seed_image._public` on every resolved address, hand-followed redirects, robots, byte cap), and the image URL taken from the third-party page goes only through `seed_image.fetch_image` (the same rule, re-checked on every redirect hop). No other client touches either URL. The route is admin-only (`require_admin`) and origin-checked, makes one model call per request and does bounded work (3 occasions). Messages carry no raw exception text. DNS rebinding remains the accepted limit already recorded in `backend/CLAUDE.md`. |
