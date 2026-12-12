---
status: planned
kind: writing (positioning brief + 2 architecture case studies) + UI / UX (`/systems` + `/now` update)
mode: gated
---

# Career Positioning, Architecture Case Studies & `/now` (epic #914, spike #915)

Positioning brief, 30-second hiring-manager audit, and case-study outlines from spike #915. Line numbers are from `main` at `8c4704cd`.

## What exists

- **Existing career surfaces:**
  - **Home (`frontend/src/pages/Home.jsx`):** Hero (`profile.tagline`, `name`, `headline`, `lede`, 6 action buttons including `Resume (PDF)`, `Email me`, `GitHub ↗`, `LinkedIn ↗`), `"At a glance"` card (`profile.facts` + `Last shipped` → `/stats#changes` + `Playing` from snapshot), `"Work"` (2 cards: `My Shelf` → `/shelf`, `This site` → `/colophon`), `"Experience"` (collapsed `homeExperience()` rows + `/about` and `/resume.pdf`), and `<ContactLine />`.
  - **About (`frontend/src/pages/About.jsx`):** Sticky aside with photo, facts, and Resume PDF; Summary (`profile.bio`); nested Guild roles + earlier employers (`experience.js`); Education/Certifications/Awards; 15 Areas of Expertise; 23 Toolbox items; `<ContactLine />`.
  - **Projects (`frontend/src/pages/Projects.jsx`, `content/projects.js`):** 2 numbered `RecordCard`s (`My Shelf` and `This site`). Note: the `differently` ("What I’d do differently.") field is built in `Projects.jsx:148-153` but currently commented out on both projects (`projects.js:58,81`).
  - **Colophon (`Colophon.jsx`) & Shelf Tour (`/shelf/how`, `HowItWorks.jsx`):** Strong existing technical storytelling — interactive 5-node `ArchitectureFigure` on `/colophon` and 9-stop walkthrough on `/shelf/how` plus interactive `/shelf/intake` replay.
- **`/now` ALREADY EXISTS (`frontend/src/pages/Now.jsx:75-214`), and is currently games-only:**
  - Reads build-time snapshots (`items`, `next`, `meta`), zero API calls.
  - Explicitly states: *"My Shelf writes this page every night, and it covers games only. My work is on the About page."* (`Now.jsx:103-107`).
  - Has **no** engineering/building section, **no** "problems I want to tackle next", and **no** Denver coffee / remote chat CTA or `<ContactLine />`.
- **Why `/blog` and `/til` were removed (`docs/planning/2026-12-06-remove-blog-til-design.md:9-27`):**
  - `/blog` (1 post) and `/til` (4 notes) looked sparse while adding upkeep across `render.yaml`, feeds, search, and baselines. Both now 301-redirect to `/`.
  - Crucially, the **markdown machinery (`vite-plugin-markdown.js`, `lib/markdownEntries.js`, `prose-classes.js`) was intentionally kept** — so curated architecture case studies can use it cleanly without reviving a blog or CMS.
- **Voice & employer-data rules (`docs/voice.md`, `docs/planning/2026-09-18-resume-copy-sync-design.md:10-12,220-223`, `CLAUDE.md:90-93`):**
  - Voice: first person, contractions, sentence case, typographic apostrophes (`’`), serial comma; no hype, no AI clichés, no self-praise adjectives.
  - Privacy/employer rule: **zero internal employer codenames, client names, or unpublished internal metrics** in the public repo. Only scrubbed resume outcomes already in `profile.js` / `experience.js` (or generic/synthetic examples tied to open personal projects like `/ledger` and `/shelf/3d`) may appear.

---

## 1-Page Positioning Brief

### 30-Second Hiring-Manager Scan Audit (`joey-haas.dev` today)

| Check (0–30 s) | Current state | Gap / Opportunity |
|---|---|---|
| **Role & level clarity** | `Home.jsx` hero + `Experience` clearly show Senior/Staff-level platform & billing/eligibility scale (`$1B annually`, `3.37M learners` in `experience.js`). | `Work` shows only `My Shelf` and `This site` — a Staff+ hiring manager sees hobby craft first and has to click into `About` or `Resume` to see distributed-systems / payments depth. |
| **Proof of architectural judgment** | `/colophon` and `/shelf/how` are unusually strong engineering artifacts, and `docs/learnings.md` shows real operational discipline. | Neither is framed as a concise Staff+ **trade-off case study** (why X over Y, failure modes, what broke in prod). `differently` on `Projects.jsx` is commented out. |
| **Current focus & conversation starter** | `Home` and `About` have `<ContactLine />` + `Resume (PDF)`, which is clean. | `/now` is games-only with zero CTA — a peer or hiring manager clicking `Now` from the footer/menu learns what Joey is playing, not what he's building or looking for next. |
| **Domain positioning (high-risk / creator-economy fintech)** | Not articulated anywhere on the site. | Needs an explicit, deliberate framing choice (see Decision D2 below). |

### Target Next Role Profile (Draft for Joey's confirmation)

- **Level:** Senior / Staff Software Engineer (IC-track, systems/platform/product-infrastructure leaning).
- **Problem shapes:** Money movement, ledgers, billing/eligibility platforms, idempotent workflows, high-integrity APIs, and pragmatic full-stack systems where correctness and operational simplicity matter.
- **Company stage / type:** Growth-stage or mature product companies (fintech, payments, creator economy, or regulated/high-compliance platforms) that value ownership, clear writing, and end-to-end reliability over resume-driven complexity.

---

## Decisions

### D1. Route choice: `/systems` (curated case studies), NOT `/blog` or `/writing`

- **Choice:** Host the 2 architecture case studies at `/systems` (index) and `/systems/<slug>/` (detail pages), using the preserved `vite-plugin-markdown.js` / `prose-classes.js` pipeline — and link them directly from Home's `Work` section.
- **Why:** `/blog` and `/til` were explicitly removed in #770 because 1–2 posts look empty under a chronological blog label. `/systems` frames 2–3 deep, evergreen architecture write-ups as a deliberate portfolio gallery (complete at 2 entries, zero pressure for a publishing cadence, no RSS/CMS/comments needed).
- **Also:** Uncomment and populate `differently` ("What I’d do differently.") on `Projects.jsx` (`content/projects.js:58,81`) — Staff+ readers scan for honest trade-off reflection.

### D2. Framing high-risk / creator-economy / adult-industry fintech interests

- **Recommendation:** Frame the interest around **hard payments & compliance engineering problems** — *high-risk merchant underwriting, creator-economy payouts, rolling reserves, chargeback/dispute resilience, multi-party splits, and double-entry ledger integrity* — rather than leading with provocative industry labels on the main Home hero.
- **Why:**
  - Keeps `joey-haas.dev` broadly compelling to mainstream fintech, B2B payments, and platform engineering teams **while** signaling unmistakable domain fluency to high-risk, creator-economy, and adult-industry fintech hiring managers (who immediately recognize rolling reserves, chargeback ratios, idempotent webhooks, and payout splits as their exact daily problems).
  - Pairs naturally with the `/ledger` interactive sandbox (epic #912) and Case Study 1 below, proving domain mastery through working systems rather than buzzwords.
  - **Needs Joey's explicit sign-off (`needs-joey`):** Confirm whether you want creator-economy / high-risk payments named explicitly on `/now` ("Problems I want to tackle next") or kept strictly to the payments/ledger engineering framing.

### D3. Evolving `/now` without breaking the nightly games snapshot

- **Choice:** Keep the existing snapshot-driven games sections on `/now` (zero API calls!), and add two static, human-edited sections **above** the games block (sourced from a new `frontend/src/content/now.js` module):
  1. **Building & thinking about** — 2–4 concise bullets on current engineering work (e.g., `/ledger` sandbox, `/shelf/3d`, Playdate game) and the problem spaces Joey wants to tackle next.
  2. **Say hello** — low-friction Denver coffee / remote engineering chat CTA (`mailto:` + LinkedIn, reusing `<ContactLine />` or a dedicated compact CTA block) so `/now` is a real conversation starter.
- **Update the disclaimer** (`Now.jsx:103-107`) so it reflects the split: the top half is hand-updated (`Updated <Month Year>`), while the games section below updates every night from My Shelf.

---

## Case Study Outlines (for `/systems`)

Both case studies follow `docs/voice.md` (first person, concrete, zero employer-confidential details, real diagrams + trade-offs). Drafted via `sdlc-writing` (`writer` subagent) once Joey approves the positioning brief.

### Case Study 1: `/systems/payments-ledger-reliability/`
**Working title:** *Designing an idempotent double-entry payout ledger (and why webhooks lie)*

- **Context & stakes:** Why creator-economy and multi-party payout systems fail silently when modeled as mutable `balance += amount` columns (duplicate webhooks, mid-flight timeouts, post-settlement chargebacks, reserve releases). Grounded in the interactive `/ledger` sandbox (epic #912) — zero employer-confidential data.
- **Architecture & invariants (Mermaid diagram):**
  - Append-only double-entry journal (`SUM(debit) == SUM(credit)` in integer minor units) + explicit payment state machine.
  - Why idempotency keys must validate payload hashes (`409` on key reuse with different amounts) and why retries after timeouts must be safe.
- **Trade-offs:**
  - Append-only journal vs. materialized balance cache (read speed vs. auditability; reconciling via trial-balance delta = 0).
  - Rolling reserves as a first-class liability account vs. ad-hoc hold flags.
  - Synchronous ledger commit vs. async webhook ingestion.
- **Failure modes & what breaks first:** Duplicate delivery under network partition, out-of-order dispute webhooks after reserve release (negative creator balance / clawback), and lock contention on hot platform-fee accounts.
- **Try it live:** Direct link to `/ledger` (once epic #912 ships; standalone diagrams work even before `/ledger` launches).

### Case Study 2: `/systems/shelf-3d-within-budgets/`
**Working title:** *Shipping a 3D bookcase on a static site without blowing the bundle or mobile frame budget*

- **Context & stakes:** Adding an interactive 3D bedroom bookcase (`/shelf/3d`) to a fast, accessible, zero-third-party personal site on Render's free tier — without regressing Lighthouse, mobile FPS, or keyboard/screen-reader parity.
- **Architecture & invariants (Mermaid diagram):**
  - Lazy route boundary + CI-enforced entry-chunk guard (`scripts/check-entry-chunk.mjs`: `three` stays 100% out of the 157 KB entry chunk).
  - Build-time `/snapshot/items.json` paint-first strategy (0 runtime API calls needed to render the room).
  - Instanced meshes (`room/caseShells.js`) + custom Three.js `EffectComposer` (no `@react-three/postprocessing`), `frameloop="demand"`, and 3-tier adaptive quality monitor (`useQuality.js`) targeting ≥ 45 fps on mobile `medium`.
- **Trade-offs:**
  - Plain Three.js builders in `room/` vs. declarative R3F mesh trees (draw-call discipline and clean disposal vs. React ergonomics).
  - `role="img"` canvas + synced DOM text twin (`ShelfList`, `RoomSheet`) vs. trying to make WebGL meshes directly screen-reader accessible.
  - Static WebP poster fallback (`RoomPoster`) for software WebGL / low-FPS devices vs. degrading into a janky canvas.
- **Real lessons learned (from `docs/learnings.md`):** Never toggling `light.visible` (shader recompile hitches), centering the canvas before raw-coordinate e2e clicks, and keeping admin class modules out of public chunks.
- **Try it live:** Direct link to `/shelf/3d` and `/shelf/how`.

---

## Open questions for Joey before implementation

1. **Positioning sign-off (`needs-joey`):** Confirm the target role profile above and how explicitly you want high-risk / creator-economy payments phrased on `/now` and `/systems`.
2. **Case Study 1 timing:** Should Case Study 1 ship alongside `/ledger` (linking to the live sandbox), or ship first as a standalone architecture write-up with static diagrams and link `/ledger` later?
3. **`Projects.jsx` `differently` blocks:** Ready to write real "What I’d do differently" notes for `My Shelf` and `This site` as part of this epic?

## Stories (sub-issues of #914, in build order)

1. **Career positioning: confirm brief & framing** (`needs-joey`) — Joey signs off on target role framing, high-risk/creator-economy wording, and `/now` bullets.
2. **Career positioning: upgrade `/now` with current focus & Denver coffee / remote chat CTA** — `frontend/src/content/now.js`, update `Now.jsx` (keep snapshot games below, add hand-edited top section + CTA), update disclaimer & tests. Waits on 1.
3. **Career positioning: `/systems` route & Case Study 2 (3D Shelf architecture)** — wire `/systems` and `/systems/shelf-3d-within-budgets/` using `vite-plugin-markdown.js` (`STATIC_PAGES`, `render.yaml`, `analytics.py`, `App.jsx`, `check-entry-chunk.mjs`), drafted via `sdlc-writing` (`writer`). Waits on 1.
4. **Career positioning: Case Study 1 (Payments & Payout Ledger Reliability)** — `/systems/payments-ledger-reliability/` drafted via `sdlc-writing` (`writer`), with Mermaid diagrams and link to `/ledger` (or standalone until #912 ships). Waits on 1, 3.
5. **Career positioning: Home `Work` showcase & `Projects.jsx` trade-off pass** — surface `/systems` from `Home.jsx` and populate `differently` in `content/projects.js` (updating visual baselines in CI). Waits on 3.

## Ship notes

- Zero backend migrations and zero runtime API calls.
- Story 3 adds `/systems` and `/systems/:slug` (requires `STATIC_PAGES`, `render.yaml` rewrite, `backend/analytics.py` `_EXACT_PATHS` + `_PATTERNS`, `App.test.jsx` `TITLES`, `changelog.md`).
- Story 5 edits `Home.jsx` and will require regenerating visual baselines via `update-visual-baselines.yml`.
- All public prose goes through `sdlc-writing` (`writer` subagent) against `docs/voice.md` and the employer-data scrub rule.

## Smoke check

- `GET /systems`, `GET /systems/shelf-3d-within-budgets/`, and `GET /systems/payments-ledger-reliability/` return their own prerendered `<title>` tags.
- `GET /now` renders both the static engineering focus + CTA and the nightly games snapshot with zero API calls.
- `e2e/smoke.spec.js` and `e2e/a11y.spec.js` pass in dark and light themes on desktop and Pixel 5.
