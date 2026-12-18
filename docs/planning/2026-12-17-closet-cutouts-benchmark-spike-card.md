---
type: spike-card
status: done
issue: 849
epic: 816
kind: spike
mode: auto
---

# Spike card: closet cutouts, benchmark models on real photos (#849)

## Question

Which open-weights background-removal model should the nightly cutout job (design D1) use,
how do cutouts look on both themes (D4), and what thresholds should the quality gate use (D3)?

## Approach

Decision 2026-12-16: local and open models only; no photo goes to a third-party API.

1. Pick 3 rembg models whose weight licences allow this use, and cite each licence.
2. A throwaway workflow on a throwaway branch (never merged) runs on a GitHub-hosted
   runner. It reads 20 stored garment photos (a mix of dark, light and patterned colours)
   with the existing `DATABASE_URL_DIRECT` secret (read-only SELECT; no secret is added),
   cuts each out with each model, and records seconds per image, peak resident memory per
   model and foreground statistics (coverage, connected parts, edge softness).
3. Renders of every model on both grounds (`#fcfbf9`, `#5a5a59`) go into an **encrypted**
   archive uploaded as a workflow artifact (3-day retention). The repo is public, so the
   archive is encrypted to a public key made for this run; the private key stays on Joey's
   Mac. Nothing derived from a photo is committed, only a results table.
4. Joey judges the renders; the findings propose the ground for dark garments (D4) and
   the gate thresholds (D3) from the numbers.

## What answers it

- A table of time, peak memory and coverage per model, with each model's weight licence.
- Renders Joey can open, side by side per photo.
- A recommended model, ground and thresholds, marked as pending Joey's verdict on edge quality.

## Timebox

About 2 hours. Out of scope: the nightly job, storage (#850) and the UI.
