---
type: plan
status: planned
issue: 1321
epic: 366
kind: fix
mode: auto
---

# Public site stats name only listed referrer domains (#1321)

## Problem

`GET /api/public/site-stats` names a referrer host when it, or any parent domain, is on
`PUBLIC_REFERRER_DOMAINS` (`backend/analytics/domain.py`). The host comes from the `ref` field of the
unauthenticated `POST /api/track`, so a caller can invent `any-words.github.com` and have it shown.

## Scope

In: the referrer names in the public answer. Out: the beacon, stored rows, rollup, admin read, page paths,
frontend. No migration.

## Solution

`public_referrer_name(host)` returns the text the public page may show for a stored host, or `None`:

| Stored host | Public name |
|---|---|
| A listed domain or a subdomain of one | The listed domain (`old.reddit.com` is `reddit.com`) |
| Any host `_GOOGLE` matches | `google.com` |
| Anything else | `None`: summed into `referrers_other` |

So every referrer the public answer can show is a constant in the code, or `''` (direct).

`summarise` takes `name_referrer` in place of `keep_referrer` and renames each referrer as it reads the rows,
before visitors are summed, the small-host fold, the cut to ten and the best-day referrer. It works where the
public answer is built, so rows already stored are covered. The admin read passes none and keeps full hosts.

## Decisions (my call)

- Google country hosts count as `google.com`: the pattern accepts any two or three letter ending, which is
  caller-chosen text too. The country split stays in the admin read.
- The minimum of five visitors applies to a domain's total across its subdomains. Only the listed name shows,
  so a subdomain's small count reveals no host.
- A visitor seen under two subdomains on one day counts twice in the domain's total, as a visitor on two days
  already does. Not worth a change to the rollup.

## Tasks

1. Test-first, in `backend/tests/test_analytics.py` and `test_analytics_routes.py`: a made-up subdomain is
   never in the public body and its visitors count under the parent; Google hosts merge; subdomains below the
   minimum each can reach it together; the best-day referrer is renamed too; the admin read keeps full hosts.
2. `analytics/domain.py`: `public_referrer_name` replaces `is_public_referrer`; `summarise` takes
   `name_referrer`. Update `analytics/routes.py` (call and module doc) and `analytics/README.md`.

Acceptance: targeted analytics tests, `ruff format --check`, `ruff check` and `pyright` pass.

## Smoke check

After the deploy, each referrer value in `/api/public/site-stats` is `''`, `google.com` or a listed domain.
`/snapshot/site-stats.json` follows at the next site build.

## Open questions

None.

## Second opinion
