---
type: plan
status: done
issue: 837
pr: 1168
epic: 808
kind: backend feature (closet ranking prompt)
mode: auto
---

# Closet looks: saved looks in the ranking prompt (#837, epic #808)

Design: `docs/planning/2026-12-10-closet-looks-design.md`, D1 and D4. Tables and routes
shipped in #835 (PR #1134). Story 5 of the epic. The repo is public: tests use made-up
garment names only.

## Goal

The ranking model sees what the owner liked, not only what they turned down. `build_prompt`
gains one line, "Outfits the owner liked: ...", with at most 3 saved looks. No extra model
call, no migration.

## Decisions

- **Pure formatter, DB loader beside the looks.** `closet_rank.looks_line(looks)` is pure
  (closet_rank stays free of FastAPI and the database); `build_prompt(..., looks=())` takes
  each look as its garment names. `closet_looks_routes.liked_looks(session, occasion,
  excluded)` reads them; `closet_today_routes` calls it with the other reads, before the
  commit that precedes the model call, and only when the model will be called.
- **Matching the occasion.** A look matches when `look.occasion == the request's occasion`.
  An untagged look (`occasion` null) matches nothing: D1 says occasion and bike are tags,
  and "matching the occasion" cannot hold for a look with none. Bike is ignored.
- **Order.** `last_applied_on` desc, never-applied last (the same order as the looks list,
  `read_looks`), then `created_at` desc, then `id`. So a look that was never applied still
  counts, behind every applied one, newest saved first.
- **Active pieces only.** A look is skipped whole when any of its pieces is not `active` or
  no longer in its slot's category (the same test as `available` in `read_looks`), or is
  turned down for the day (`request.excluded`). Skipped looks do not use up the cap: the 3
  are the first 3 that qualify. The prompt never gets a partial look.
- **By name.** Each look is its garment names in slot order joined with " + ", looks joined
  with "; ", e.g. `Outfits the owner liked: grey tee + jeans + sneakers; ...`. The look's own
  name and note are not sent (free text, and the pieces are what the model can use).
- **Cap.** `LOOKS_CAP = 3` in `closet_rank`, enforced in the formatter and the loader.
- **Placement.** After the turned-down line, before "Slots to fill".
- **Week call.** The one-call week prompt (`closet_week.py`) is untouched: it ranks seven days
  at once and the looks line is per occasion. Rules-only plans (snapshot, `use_model=False`)
  read no looks.
- **Changelog.** None: the closet is admin-only, and the public changelog covers shipped
  public pages.

## Measurement (acceptance 1)

No recorded ranking request exists in the repo (fixtures hold none). A representative one
is built once in a scratch script (not committed): the closet's real shortlist shape, 12
candidates per slot (`CANDIDATES_PER_SLOT`) for outer, mid, top, bottom, shoes, with the
profile lines and a turned-down line, then 3 looks of 3 to 5 pieces. Tokens are estimated
at 4 characters each (no tokenizer in the repo).

Run 2026-12-15 (48 shortlisted garments over 4 slots, two profile lines, three turned-down
entries, Not-this reasons; looks of 4 pieces each; instructions alone are 910 chars):

| Prompt | Chars | Approx tokens (chars / 4) | Delta |
|---|---|---|---|
| Before (no looks) | 6,843 | 1,711 | |
| 1 look | 6,937 | 1,734 | +94 chars, +24 tokens, +1.4% |
| 2 looks | 7,000 | 1,750 | +157 chars, +39 tokens, +2.3% |
| 3 looks (the cap) | 7,056 | 1,764 | +213 chars, +53 tokens, +3.1% |

About 18 tokens a look, under D4's 40-60 estimate (garment names are short, no look name or
note is sent). The cap of 3 costs about 3% of the prompt, so it stays at 3. Caveat: the
request is synthetic and the token count is a character estimate, not a tokenizer's.

## Tasks

- [x] Plan doc and index, commit.
- [x] Red: `looks_line` and `build_prompt(looks=...)` tests (`tests/test_closet_rank.py`),
  `liked_looks` and the route wiring tests (`tests/test_closet_looks_prompt.py`).
- [x] Green: `closet_rank.looks_line` and `looks` argument; `liked_looks`; wiring.
- [x] Measure; record numbers here.
- [x] `backend/CLAUDE.md` note under Saved looks; `backend/README.md` if the closet section
  covers the prompt.
- [ ] Push `837-looks-ranking-prompt`; no PR.
