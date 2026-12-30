---
type: spike-findings
status: done
issue: 849
epic: 816
kind: spike
mode: auto
---

# Spike findings: closet cutouts, benchmark models on real photos (#849)

Card: [2026-12-17-closet-cutouts-benchmark-spike-card.md](2026-12-17-closet-cutouts-benchmark-spike-card.md).
Design: [2026-12-10-closet-cutouts-design.md](2026-12-10-closet-cutouts-design.md) (D1, D3, D4).

**The edge-quality verdict is Joey's, from the renders.** The numbers below say which
models are affordable; they cannot say which one looks right.

## What was run

- GitHub-hosted `ubuntu-latest` runner (run 50213739493, 2026-12-17), CPU only, rembg with
  onnxruntime, one process per model so peak memory is that model's own.
- 20 stored garment photos (800px WebP, white ground as stored): 10 dark (black, navy,
  brown, grey) and 10 others, picked by a stable hash. Read-only select with the existing
  `DATABASE_URL_DIRECT` secret; no secret was added and no photo left GitHub or the Mac.
- The workflow lived on a throwaway branch (never merged, since deleted). The repo is
  public, so the renders were encrypted to a one-off public key before upload and the
  artifact kept for 3 days. Only counts and timings were left unencrypted.
- Nothing derived from a photo is in this repo: this file holds numbers only.

## Models and weight licences

| Model (rembg name) | Code / weights licence | Source |
|---|---|---|
| `u2net` | Apache-2.0 | https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE |
| `isnet-general-use` | Apache-2.0 | https://github.com/xuebinqin/DIS/blob/main/LICENSE.md |
| `birefnet-general-lite` | MIT | https://github.com/ZhengPeng7/BiRefNet/blob/main/LICENSE (Hugging Face card: `license: mit`) |

rembg itself is MIT (https://github.com/danielgatis/rembg/blob/main/LICENSE.txt). rembg
downloads the ONNX files from its own GitHub release; I checked the upstream repo licences,
not the release page. Excluded: BRIA RMBG 1.4/2.0 (non-commercial weights) and Photoroom
(decision 2026-12-16). The training datasets' own terms were not checked; this is a personal,
non-commercial site.

## Results (20 photos, 4 vCPU runner)

| Model | Load | Time per image (median / max) | Peak memory | Coverage min / median / max | Photos with 2+ parts | Soft-edge ratio (median) |
|---|---|---|---|---|---|---|
| `u2net` | 2.9 s | 0.70 s / 0.76 s | 1.5 GB | 27% / 39% / 60% | 0 | 3.9 |
| `isnet-general-use` | 3.0 s | 1.87 s / 2.32 s | 1.7 GB | 26% / 39% / 60% | 1 | 3.8 |
| `birefnet-general-lite` | 4.7 s | 8.74 s / 10.2 s | 12.2 GB | 24% / 39% / 60% | 0 | 1.9 |

Coverage is the share of the frame with alpha above 50%. "Parts" counts connected pieces
larger than 0.5% of the frame. Soft-edge ratio is partly transparent pixels per edge pixel:
lower is a crisper edge (BiRefNet), higher a softer one.

Cost: the whole closet is small, so time is not the constraint for any model (even
BiRefNet at 25 a night is about 4 minutes). Memory is: BiRefNet's 12 GB peak leaves a
16 GB runner with little headroom and rules out a laptop or a smaller runner.

## What the renders show (my reading, for Joey to overrule)

- By the numbers all three cut the 20 photos without a gross failure: no empty or full-frame result.
- `isnet-general-use` left a translucent patch in the dark lower body of one striped sweater (I looked closely at 3 of the 20 sheets)
  (visible on the light ground); the others did not.
- `u2net` leaves a slightly lighter fringe on some edges; `birefnet-general-lite` has the
  crispest edges.
- On `#5a5a59`, a black or navy garment is readable but low contrast; on `#fcfbf9` the
  same cutouts look right.

## D4: ground for dark garments

Recommendation: keep `object-contain` and, for garments whose cutout is dark (mean
luminance of the foreground under about 0.25), draw the piece on a light chip (`#fcfbf9`
or a warm light grey) inside the dark-theme tile, rather than directly on `#5a5a59`. The
light-surface half of every render is how that chip looks; Joey picks the exact tone.
Everything else sits directly on the theme ground. A soft drop shadow is the fallback if the
chip looks heavy. Not tested: the chip and shadow in the real tile (story 4).

## D3: quality-gate thresholds

None of the 60 cutouts was bad, so the gate cannot be validated against a failure here;
the thresholds are set outside the observed range and need re-checking on the first night
of real output.

| Check | Observed (20 photos) | Proposed rejection |
|---|---|---|
| Foreground share of frame | 24% to 60% | under 8% or over 85% (the design's 5% / 95% is too loose: a missed white ground lands near 100%) |
| Connected parts (each over 0.5% of the frame) | 1, one photo 2 | more than 4 (pairs such as shoes are legitimate: 2) |
| Largest part's share of the foreground | 0.965 to 1.0 | under 0.85 |
| Touches the image border | 4 of 20 | not a gate: tight crops touch it |

Note 2026-12-30 (#1281): for `shoes` the largest-part check now counts the two largest parts
together against the same 0.85, so a separated pair passes. Other categories are unchanged.

## Recommendation

1. **Model: `u2net`** if Joey sees no edge-quality gap that matters: Apache-2.0, 0.7 s and
   1.5 GB per image, the cheapest and the safest on memory. The fallback is
   `birefnet-general-lite` (MIT, crispest edges) at about 12x the time and 8x the memory;
   only worth it if the renders show u2net's fringe on the closet's pieces.
   `isnet-general-use` is not recommended: slower than u2net and the translucent-patch
   defect.
2. Ground and thresholds as above.
3. Story 3 (nightly job) installs `rembg[cpu]` on the runner only; the web service gains
   nothing. Pin the model name and rembg version.

## Open question for Joey

Looking at the renders (artifact in the #849 comment, decrypt steps there): is `u2net`'s edge
good enough, and do you want the light chip behind dark garments on the dark theme?

## Deviations

- Second opinion from Gemini is owed (quota exhausted until 2026-12-21); queued in
  `~/.claude/docs/planning/gemini-owed.md` for the card and for these findings.

## Second opinion

Gate: spike findings (catch-up 2026-12-21, Joey approved). Model: gemini-4-carbon-medium. Conversation: b9cff7dd-ca76-4008-a520-5df780881aa8 (one call covering #849 and #853). Verdict: fix first. No denied actions. The cutout step has shipped (#850, #851, #1253), so each finding was checked against main; nothing was changed.

| # | Finding | Severity | Disposition |
|---|---|---|---|
| 1 | Renders were judged on `--surface`; garment tiles use `--sunken` (`--muted` is `var(--sunken)`, `#232322` dark) | Critical (Gemini); Important (verified: true) | noted: the dark-chip decision moved to a measured `cutout_luma` in #1253; no separate change |
| 2 | D3 `largest part >= 0.85` rejects a separated pair of shoes that `parts <= 4` allows | Critical (Gemini); Important (verified in `scripts/cutouts.py` `gate`; fails safe) | accepted: bug issue #1281 |
| 3 | Only 3 of 20 sheets were inspected; white-on-white garments were not sampled | Important | noted: rejections are logged and a rejected photo keeps its plain image |
| 4 | White-matte decontamination of the `u2net` fringe was not weighed before BiRefNet | Important (Gemini); Minor | noted |
| 5 | The D4 luminance rule left its colour space undefined | Important (Gemini); Minor (measured luma replaced it) | noted |
| 6 | Output WebP size and thumb resize memory were not measured | Important (Gemini); Minor | noted |
| 7 | Transitive dependencies and weights are not pinned in `nightly.yml` | Important (Gemini); Minor | noted: the token-in-install half is bug #1279 |
| 8 | Direct DB credential on a throwaway branch in a public repo; model-weight licence terms unchecked | Minor | noted |

Bugs filed: #1281 (finding 2).
