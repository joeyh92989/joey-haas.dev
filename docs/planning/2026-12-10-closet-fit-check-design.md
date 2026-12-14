---
type: design
status: planned
kind: feature (read-only admin route + admin UI), plus one bug fix
mode: gated
---

# Closet "Should I buy this?" fit check (epic #812, spike #813)

Decisions from spike #813. Line numbers are from `main` at `ef17ed80`. The repo is public:
no real product links, stores or garment names in this doc, tests or fixtures beyond the
recorded resolver fixtures already in the repo.

## Problem

Before buying, the owner wants to know: does this go with what I own, do I already own
three of it, and does it fill a slot the picker keeps running short on? Match this
(`POST /api/closet/match`, `closet_today_routes.py:2845`) answers part of that from a
photo; a product link is what the owner actually has when shopping.

## What exists

- Match this takes a photo, tags it with one `closet_tag` call (`build_prompt(1)`,
  `TAG_SCHEMA`), builds a transient piece (`_transient`, id `match`) and runs `make_plan`
  around it. Nothing is written.
- `closet_resolver.resolve(url)` (`:789`) returns title, brand, currency and colours (name,
  image URL, price, sizes). It parses **no category**; warmth and formality are never in a
  product page. It holds no DB session and has its own guarded fetcher (`check_url`,
  `Fetcher`, sharing `seed_image._public`). Product images are fetched with
  `intake.seed_image.fetch_image`.
- `duplicate_clusters` (`closet.py:1105`) takes `Held`, not `Piece`; the key is (category,
  primary colour, formality) over active pieces; a cluster is more than 3.
- **Bug found:** `/match` reads the profile and the day override, then makes the tag call
  (up to the 150 s Gemini budget) without releasing the transaction. That breaks the #645
  rule (`backend/CLAUDE.md`, `db.release_transaction`), and no probe in
  `tests/test_no_transaction_across_slow_calls.py` covers `/match`. Seen by reading the
  code (lines 2845-2886), not by running it.

## Decisions

### D1. Category, warmth and formality come from the existing photo tagger

The candidate's chosen colour image is fetched through `fetch_image` and tagged with the
same `closet_tag` call Match this uses. The store's colour name wins over the model's
colour (`COLOUR_FIELDS`, `closet_colors.colour_family`). No pickers: they add three taps
to a check meant to be quick, and the tagger is already trusted for intake. No title
heuristics for warmth or formality. If the link has no image or the tag fails, the answer
says so and scores nothing; it never guesses.

Cost: one model call per check (seconds on a good day, up to the provider budget on a bad
one). Placement uses rule picks only (`use_model=False`), so there is no second call.

### D2. The answer is read-only and shaped for a decision

`POST /api/closet/fit-check {url, colour?}` returns:

- **Fits:** for each of up to 3 occasions (the profile's most frequent weekly occasions
  that the piece's formality allows), how many closet pieces in each other core slot it
  pairs with, and up to 3 sample outfits (`template`), planned with a typed weather read
  in the middle of the piece's own warmth band so a heavy coat is judged in the cold.
  "Pairs with N" per slot, not a multiplied "unlocks 1,240 outfits": the product of pool
  sizes would mislead.
- **Overlap:** the active pieces sharing its (category, primary colour, formality) key.
  Warn from 2 owned, a lower bar than Review's cull (more than 3): this is a buying
  decision.
- **Gap:** whether its slot and warmth band match a recurring short slot from the Gap
  Finder (#810, D3), reusing that query rather than writing a second one.

Writes nothing: no garment, product, intake entry or plan row. Same pattern as What-if.

### D3. Transactions and fetches

The route releases its transaction before `resolve`, the image fetch and the tag call, then
reads the closet after. Same fix in `/match`. A probe for each in
`test_no_transaction_across_slow_calls.py`. `backend/CLAUDE.md`'s line saying every fetch
goes through `seed_image`'s guard is reworded: the resolver shares the address rule, not
the code.

### D4. UI: a link tab in Match this

The Match this sheet on Today gains "Paste a link" beside "Take a photo". Colour chips
when the product has several. No wishlist (epic out of scope).

### D5. No rate limit

Every closet route is admin-only (`require_admin`) and origin-checked; one owner, one
call per check. No limiter.

## Stories (sub-issues of #812, in build order)

1. **Closet fit check: Match this holds a transaction through the tag call** (`bug`) —
   release before the call, add the probe. Independent; can ship first.
2. **Closet fit check: fit-check route** — resolve, fetch, tag, the "Fits" block (D1, D2
   first bullet), D3 release and probe, CLAUDE.md wording. Recorded resolver fixtures; a
   fake provider for the tag. Waits on 1.
3. **Closet fit check: overlap and gap blocks** — the transient `Held` overlap check and the
   Gap Finder match. Waits on 2 and on #810's insights route story (the shared gap query).
4. **Closet fit check: Paste a link in Match this** — the tab, colour chips, the three
   blocks, the "could not read the photo" state. Changelog entry. Waits on 2; shows
   overlap and gap once 3 lands.

## Ship notes

No migration. Admin-only. Story 1 is a behaviour-preserving fix.

## Smoke check

None beyond the existing closet 401 checks; optionally add `POST /api/closet/fit-check` →
401 unauthenticated in story 2.
