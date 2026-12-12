---
status: planned
kind: architectural (new public interactive API + double-entry engine) + UI / UX (new public page `/ledger`)
mode: gated
---

# Interactive Payments & Creator Payout Ledger Sandbox (`/ledger`) (epic #912, spike #913)

Decisions, annotated state machine, double-entry schema, and OpenAPI contract from spike #913. Line numbers are from `main` at `8c4704cd`.

## What exists

- **Public interactive API & write-guard patterns (`backend/main.py:115-136,247-259`, `backend/submissions.py`, `backend/daily_cap.py`, `backend/request_body.py`, `backend/origin_check.py`):**
  - Middleware stack guarantees `{"detail": ...}` JSON errors (`errors.py:23-64`), strict `Origin` validation on unsafe methods (`origin_check.py:27-51`, `403` for foreign origins), and explicit CORS allowlist (`config.py:108-120`).
  - Reusable abuse guards already exist: `read_capped(request, limit)` (`request_body.py:8-15`), `DailyCap` (`daily_cap.py:7-49`, UTC-daily per-IP-hash and site-wide cap), `client_ip()` / `cap_key()` (`analytics.py:155-170,216-240`), and `is_automated(ua)` (`analytics.py`).
- **Public-page API invariant & cold-API UX (`CLAUDE.md:10-19`, `LoadState.jsx`, `waits.js`, `status.js`):**
  - Currently only `/shelf*` and `/stats` call the Render free-tier API (which sleeps after ~15 min idle).
  - `/ledger` intentionally calls real FastAPI endpoints to demonstrate backend idempotency and double-entry accounting, so `CLAUDE.md`'s public-API list will explicitly include `/ledger` — **and** the page must paint its initial scenario, diagram, and empty ledger immediately from static content while showing `WAKING` (`status.js:11-12`) after `SLOW_LOAD_AFTER_S` (3 s) only if an action hits a cold API.
- **Interactive SVG diagram & Archive Catalogue rules (`ArchitectureFigure.jsx:60-195`, `Capture.jsx`, `tokens.css`, `designConsistency.test.js`):**
  - Diagrams follow `<figure>` → `<svg role="img" aria-label="...">` + `<figcaption>` `<ol>` text twin (all interactive links/controls live in DOM, never inside `role="img"`). Instant state swaps avoid reduced-motion issues (`base.css:194-221`).
  - Never use `--accent` for text in dark mode (3.49:1) — use `--accent-text` (`tokens.css:50-63`); differentiate state pills by 3:1 border (`TOUR_PILL`, `tourClasses.js:102-113`); `PageHeader` for `h1`; 44 px phone targets (`max-[700px]:min-h-11`).
- **Route & smoke gates:**
  - `App.jsx`, `STATIC_PAGES` (`pages.js`), `render.yaml` (`/ledger -> /ledger/index.html`, verified 1:1 by `prerender-lib.test.mjs:766-789`), `WIDE_ROUTES` (`RootLayout.jsx:64-106`, `75rem`), `backend/analytics.py` `_EXACT_PATHS` (verified by `test_analytics.py:374-380`), and `scripts/smoke.sh:301` `PRIVATE_KEYS` (avoid keys named `note`, `notes`, `price`, `region`, `batch_id`, `snapshot` in public JSON responses).

## Annotated state-machine diagram (60-second hiring-manager mental model)

Every payment moves through a strict, server-enforced state machine. Every transition writes a balanced double-entry journal (`SUM(debit_cents) == SUM(credit_cents)`) and records its `idempotency_key` so retries and duplicate webhooks are provably safe.

```mermaid
stateDiagram-v2
  [*] --> pending : POST /pay<br/>(auth + idempotency_key)
  pending --> captured : Capture succeeds<br/>(DR Clearing 10000 / CR Platform Fee 1500,<br/>CR Creator Payable 7650, CR Rolling Reserve 850)
  pending --> failed : Timeout / processor decline<br/>(no ledger posting; safe to retry with same key)
  failed --> captured : Retry with same idempotency_key<br/>(recovers cleanly, zero double-charge)
  captured --> captured : Duplicate webhook (same idempotency_key)<br/>(200 idempotent replay, 0 new journal rows)
  captured --> settled : Release rolling reserve<br/>(DR Rolling Reserve 850 / CR Creator Payable 850)
  captured --> disputed : Chargeback opened<br/>(DR Creator Payable 7650, DR Rolling Reserve 850,<br/>DR Platform Fee 1500 / CR Chargeback Clearing 10000<br/>+ DR Creator Payable 1500 / CR Dispute Fee 1500)
  settled --> disputed : Post-settlement chargeback<br/>(creator balance can go negative -> clawback)
  disputed --> [*] : Terminal in MVP
```

### The 4 Hiring-Manager Scenarios (under 60 seconds)

| # | Action button | What it demonstrates | Ledger & HTTP result |
|---|---|---|---|
| 1 | **Trigger \$100 creator payment** | Happy-path split (15% platform fee = \$15.00, 10% of net = \$8.50 rolling reserve hold, \$76.50 creator payable) | `201 Created` — 1 transaction, 4 balanced journal rows (`DR 10000 == CR 10000`) |
| 2 | **Inject duplicate webhook** | At-least-once webhook delivery with identical `idempotency_key` | `200 OK` (`replayed: true`) — **0 new journal rows**, same response body, explicit replay banner |
| 3 | **Simulate timeout & retry** | First attempt times out before commit (`504` / `pending` → `failed`), client retries with the same `idempotency_key` | Attempt 1 writes 0 settled rows; Retry commits cleanly once (`replayed: false`, balanced ledger) |
| 4 | **Trigger chargeback (or Release reserve)** | High-risk creator-economy reality: reserve absorbs part of clawback, \$15 dispute fee posts, balance stays mathematically zero-sum | `200 OK` — reversing journal entry + fee entry; `trial_balance_delta_cents == 0` invariant highlighted live |

## Decisions

### D1. Minimal double-entry data model (integer minor units, zero-sum invariant)

- **Currency representation:** All amounts are **positive integers in minor units (`amount_cents`)** paired with `side: "debit" | "credit"`. Never use floats.
- **Chart of accounts (6 accounts — small enough to scan in 10 seconds):**
  1. `processor_clearing` (Asset) — cash owed by payment processor
  2. `platform_fee_revenue` (Revenue) — platform take (15%)
  3. `creator_payable` (Liability) — withdrawable creator balance
  4. `rolling_reserve_held` (Liability) — 10% creator reserve held against disputes
  5. `chargeback_clearing` (Contra-Asset / Liability) — disputed funds returned to card network
  6. `dispute_fee_expense` (Expense / Recovery) — \$15.00 card-network chargeback fee
- **Core dataclasses (`backend/ledger_engine.py`, pure Python — zero FastAPI/SQLAlchemy imports):**
  - `JournalLine(entry_id, account, side, amount_cents, memo_label)`
  - `JournalEntry(id, payment_id, event_type, idempotency_key, created_at, lines: tuple[JournalLine, ...])` — constructor asserts `sum(debits) == sum(credits)` and `len(lines) >= 2` (raising `UnbalancedEntryError` if violated).
  - `PaymentRecord(payment_id, amount_cents, status, idempotency_key, reserve_released, created_at)`
  - `LedgerSession(session_id, payments, entries, idempotency_cache, balances, trial_balance_delta_cents)`

### D2. Ephemeral in-memory session store (no Postgres writes, no migration for MVP)

- **Choice:** Store sandbox sessions in a bounded in-memory LRU + TTL store (`MAX_SESSIONS = 500`, `SESSION_TTL_S = 1800`, `MAX_EVENTS_PER_SESSION = 40`) protected by an `asyncio.Lock`, plus `DailyCap(limit=60, total=2000)` and `read_capped(..., 2048)` on all `POST` routes.
- **Why:** Epic #912 explicitly defers user auth and persistent multi-user state. Keeping sandbox state ephemeral in RAM means:
  - Zero Postgres migrations and zero risk of public visitors filling Neon storage.
  - Peak memory for 500 full sessions × 40 entries is < 5 MB on Render's free tier.
  - If Render restarts or a session expires (`404 {"detail": "session_expired"}`), the UI transparently offers a one-click **Reset sandbox** (creates a fresh session).
- **Smoke-key safety (`scripts/smoke.sh:301`):** Avoid JSON keys named `note`, `notes`, `price`, `region`, `batch_id`, or `snapshot`. Use `memo_label`, `amount_cents`, `journal_entries`, `ledger_state`.

### D3. FastAPI OpenAPI contract (`backend/ledger_routes.py`, mounted at `/api/public/ledger`)

All routes live under `/api/public/ledger`, enforce `origin_check`, `read_capped(2048)`, `is_automated`, and `DailyCap`, and return strict Pydantic `response_model`s:

```yaml
openapi: 3.1.0
info:
  title: Creator Payout Ledger Sandbox API
  version: 0.1.0
paths:
  /api/public/ledger/sessions:
    post:
      summary: Create a fresh ephemeral sandbox session
      responses:
        "201":
          description: New empty ledger session
          content:
            application/json:
              schema: { $ref: "#/components/schemas/LedgerStateOut" }
        "429": { description: Rate limit exceeded }

  /api/public/ledger/sessions/{session_id}/pay:
    post:
      summary: Action 1 — Trigger a creator payment (15% fee, 10% rolling reserve)
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [idempotency_key, amount_cents]
              properties:
                idempotency_key: { type: string, minLength: 8, maxLength: 64 }
                amount_cents: { type: integer, minimum: 100, maximum: 1000000, default: 10000 }
      responses:
        "201": { description: Payment captured and journal posted, content: { application/json: { schema: { $ref: "#/components/schemas/ActionResultOut" } } } }
        "200": { description: Idempotent replay (same key + payload), content: { application/json: { schema: { $ref: "#/components/schemas/ActionResultOut" } } } }
        "409": { description: Idempotency key reused with conflicting payload }
        "404": { description: Session expired or unknown }

  /api/public/ledger/sessions/{session_id}/webhook-duplicate:
    post:
      summary: Action 2 — Inject a duplicate webhook for an existing payment
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [payment_id]
              properties:
                payment_id: { type: string }
      responses:
        "200": { description: Duplicate detected via idempotency key; zero new journal rows, content: { application/json: { schema: { $ref: "#/components/schemas/ActionResultOut" } } } }
        "404": { description: Session or payment not found }

  /api/public/ledger/sessions/{session_id}/timeout-retry:
    post:
      summary: Action 3 — Simulate processor timeout (step=timeout) or safe retry (step=retry)
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [idempotency_key, step]
              properties:
                idempotency_key: { type: string, minLength: 8, maxLength: 64 }
                amount_cents: { type: integer, minimum: 100, maximum: 1000000, default: 10000 }
                step: { type: string, enum: [timeout, retry] }
      responses:
        "200": { description: Timeout recorded (0 postings) or retry recovered cleanly, content: { application/json: { schema: { $ref: "#/components/schemas/ActionResultOut" } } } }
        "409": { description: Invalid state transition }

  /api/public/ledger/sessions/{session_id}/chargeback:
    post:
      summary: Action 4a — Trigger a card-network chargeback + $15 dispute fee
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [payment_id, idempotency_key]
              properties:
                payment_id: { type: string }
                idempotency_key: { type: string, minLength: 8, maxLength: 64 }
      responses:
        "200": { description: Chargeback & dispute fee journal posted, content: { application/json: { schema: { $ref: "#/components/schemas/ActionResultOut" } } } }
        "409": { description: Payment not in captured/settled state or already disputed }

  /api/public/ledger/sessions/{session_id}/release-reserve:
    post:
      summary: Action 4b — Release held rolling reserve to creator payable
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [payment_id, idempotency_key]
              properties:
                payment_id: { type: string }
                idempotency_key: { type: string, minLength: 8, maxLength: 64 }
      responses:
        "200": { description: Reserve released to creator_payable, content: { application/json: { schema: { $ref: "#/components/schemas/ActionResultOut" } } } }
        "409": { description: Reserve already released or payment disputed }

components:
  schemas:
    ActionResultOut:
      type: object
      required: [replayed, http_status_note, event_summary, ledger_state]
      properties:
        replayed: { type: boolean }
        http_status_note: { type: string }
        event_summary: { type: string }
        ledger_state: { $ref: "#/components/schemas/LedgerStateOut" }
    LedgerStateOut:
      type: object
      required: [session_id, payments, journal_entries, account_balances_cents, trial_balance_delta_cents]
      properties:
        session_id: { type: string }
        payments: { type: array, items: { type: object } }
        journal_entries: { type: array, items: { type: object } }
        account_balances_cents: { type: object, additionalProperties: { type: integer } }
        trial_balance_delta_cents: { type: integer, const: 0 }
```

### D4. Cold-API resilience & accessibility on `/ledger`

- **Instant first paint:** `/ledger` renders the full explainer, interactive state-machine diagram, chart of accounts, and the 4 scenario buttons statically with zero initial blocking fetch.
- **Lazy session creation on first action:** Clicking any action creates a session if none exists; if the free-tier API is asleep, `LoadState` / `useElapsed` surfaces `WAKING` after 3 s (`status.js:11-12`).
- **Accessible diagram + ledger table:**
  - State-machine SVG follows `ArchitectureFigure.jsx` (`<svg role="img">` + interactive `<ol>` step twin; instant state highlight, no required animations).
  - Live journal table sits inside `CaptureTable` / scrollable wrapper (`overflow-x-auto`) with `aria-live="polite"` announcing each action's outcome and `"Ledger balanced: $0.00 delta"`.

### D5. Open questions for Joey before implementation

1. **Public API invariant:** Confirm we're good adding `/ledger` alongside `/shelf*` and `/stats` in `CLAUDE.md`'s public-API list (with zero blocking fetch on initial page load).
2. **Fee/reserve numbers:** Are 15% platform fee, 10% rolling reserve, and \$15 dispute fee the right illustrative defaults for creator-economy payouts?

## Stories (sub-issues of #912, in build order)

1. **Ledger: pure double-entry engine & state machine** — `backend/ledger_engine.py` (6 accounts, balanced `JournalEntry` invariant, idempotency key + payload hash conflict check, all 4 scenarios) + thorough pytest unit tests (including property/invariant check that `trial_balance_delta_cents == 0` after every sequence).
2. **Ledger: ephemeral FastAPI router & abuse guards** — `backend/ledger_routes.py` mounted in `backend/main.py`, bounded LRU/TTL session store, `DailyCap`, `read_capped`, `origin_check`, OpenAPI contract tests, and `PRIVATE_KEYS` check. Waits on 1.
3. **Ledger: `/ledger` UI, state-machine diagram & live journal table** — `Ledger.jsx` (Archive Catalogue `PageHeader`, 4 action buttons, live state-machine `<svg role="img">` + `<ol>` twin, balanced journal table, waking-API copy, `aria-live` announcements, 44 px phone targets). Waits on 2.
4. **Ledger: public route wiring, prerender & launch** — `App.jsx`, `App.test.jsx`, `STATIC_PAGES`, `WIDE_ROUTES`, `render.yaml` rewrite, `check-entry-chunk.mjs`, `backend/analytics.py`, `CLAUDE.md` public-API note, `changelog.md`, and `/security-review` on the public POST endpoints. Waits on 3.

## Ship notes

- No database migration (ephemeral in-memory store).
- Story 2 adds public POST endpoints: run `/security-review` on the diff (`sdlc-execution` rule for public write paths).
- Story 4 updates `render.yaml` (`/ledger -> /ledger/index.html`) and `backend/analytics.py` (`"/ledger"`).

## Smoke check

- `GET /ledger` returns its own prerendered `<title>`.
- `POST /api/public/ledger/sessions` → `POST .../pay` → `POST .../webhook-duplicate` returns `201` then `200` with `replayed: true`, `trial_balance_delta_cents: 0`, and passes `PRIVATE_KEYS` in `scripts/smoke.sh`.
- Foreign `Origin` header on `POST /api/public/ledger/sessions` returns `403`.
