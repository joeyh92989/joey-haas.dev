---
type: plan
status: done
pr: 1273
issue: 1272
epic: 366
kind: small fix
mode: auto
---

# About photo test walks every JPEG marker up to SOS (#1272)

## Problem

`frontend/src/assets/joey.test.js` `inspect()` returns at the first SOF marker, so an APP1 (Exif/XMP), APP2 (ICC),
APP13 (IPTC) or COM segment placed after SOF is never seen. The text search for `Exif` and `GPS` catches some of
these only by luck. The committed file is clean today; the test must not depend on that.

## Design

- `inspect(buf)` keeps walking markers after SOF and stops at SOS (`0xDA`, entropy-coded data follows, no more
  headers). It returns `{ width, height, markers }`, where `markers` is every marker id seen up to and including SOS.
- Standalone markers without a length (SOI, EOI, RSTn `0xD0-0xD7`, TEM `0x01`) are skipped; `0xFF` fill bytes are
  skipped. Anything else reads a length.
- The metadata test asserts the segments are exactly APP0 (JFIF) plus the structural ones: no APP1, APP2, APP13,
  APP3-APP12/14/15 or COM (`0xFE`). Simplest form: no marker in `0xE1-0xEF` and no `0xFE`.
- `inspect` and the marker walk are exported from a small helper `frontend/src/assets/jpegMarkers.js` so the test can
  feed it synthetic buffers; knip must stay clean (the helper is used by the test only, so it lives next to the test
  under the repo's knip config; check it).
- Test-first: a synthetic buffer builder makes a minimal JPEG (SOI, APP0, SOF0, COM, SOS). Tests:
  - the OLD walker (copied into the test as a documented "old behaviour" fixture, not shipped) returns clean on the
    COM-after-SOF buffer, proving the gap;
  - the new walker reports `0xFE` on it, and the metadata assertion fails for it (`expect(...).toThrow` on the
    assertion helper) for COM, APP1, APP2 and APP13 placed after SOF;
  - the committed `joey.jpg` still passes.

## Files owned

`frontend/src/assets/joey.test.js`, `frontend/src/assets/jpegMarkers.js` (new, if needed).

## Checks

`npm run lint`, `npm run format:check` (or the repo's names), `npx knip`, `npx vitest run src/assets/joey.test.js`.

## Reviews

Gemini plan gate: OWED (quota, until 2026-12-21). Final whole-branch review: Opus.
