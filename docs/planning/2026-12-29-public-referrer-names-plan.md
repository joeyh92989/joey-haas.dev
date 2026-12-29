---
type: plan
status: done
pr: 1347
issue: [1321, 1352]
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

In: the referrer names in the public answer, and (#1352, below) the digits in its page paths. Out: the beacon,
stored rows, rollup, admin read, frontend. No migration.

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
- A visitor seen under two subdomains on one day counts twice in the domain's total, so a referrer's count can
  pass that day's visitors. The stored rows hold one count per host, so an exact total needs a rollup change,
  which is not worth it: it only raises the count of a listed name, and the visitor hash includes the user
  agent, so a caller could already do that.
- No changelog entry: a fix with nothing new to use.

## Tasks

1. Test-first, in `backend/tests/test_analytics.py` and `test_analytics_routes.py`: a made-up subdomain is
   never in the public body and its visitors count under the parent; Google hosts merge; subdomains below the
   minimum each can reach it together; the best-day referrer is renamed too; the admin read keeps full hosts.
2. `analytics/domain.py`: `public_referrer_name` replaces `is_public_referrer`; `summarise` takes
   `name_referrer`. Update `analytics/routes.py` (call and module doc) and `analytics/README.md`.

Acceptance: targeted analytics tests, `ruff format --check`, `ruff check` and `pyright` pass.

## Added: page addresses with chosen numbers (#1352)

The reviews of #1321 found that the public page list accepts digits that match no page: any year or month, and
any issue, edition or volume part under a public item (the edition suffix has no length limit). `is_public_path`
now accepts them only when the page exists. It works on the public read, so stored rows are covered; the
beacon, the admin read and the totals do not change.

| Path | Listed when |
|---|---|
| `/shelf/<key>/<part>` | The public comic `<key>` has that page: an issue number or owned volume slug, as `public.issues.load_comic_index` answers (the list the build makes pages from) |
| `/shelf/year/<y>` | A public item has a finish or a play session in `<y>`, or `<y>` is the current year |
| `/shelf/journal/<y>-<m>` | The same, by month |

The `/spine` forms follow the same rules.

My call on "can exist": the page has content, or is the current one (both sides of midnight UTC, since the
owner's date can be a day behind). A calendar range would still let a visitor pick among hundreds of months. An
empty past year or month renders, but nothing on the site links to it, so it leaves the list. The cost is the
comic index (a handful of queries) and one date query, inside the hour-long cache.

Task 3, test-first: the issue's addresses never appear, rows already rolled up included; real issue, edition,
volume, year and month pages still do; the admin read and view totals are unchanged.

## Smoke check

After the deploy, each referrer value in `/api/public/site-stats` is `''`, `google.com` or a listed domain.
`/snapshot/site-stats.json` follows at the next site build.

## Open questions

None.

## Second opinion

Gate: final review. Model: `gemini-4-neon-high`. Conversation `9f792d8a-76ce-410c-8e9e-71c631901ef9`.
Verdict: fix first.

| Finding | Severity | Disposition |
|---|---|---|
| Summing subdomains can count one visitor twice and reach the five-visitor minimum | Important (Minor once checked: the user agent is part of the visitor hash, so this gives a caller nothing new, and only a listed name shows) | noted: recorded under Decisions, with the earlier comparison to two days corrected |
| Page paths can still carry caller-chosen digits (dates, item parts) | Important | rejected for this branch: older than it and outside #1321, which is about referrers; reported as a follow-up |
| The smoke check is manual and the static snapshot can be stale | Important | rejected: `deploy.yml` rebuilds the static site once the API is live; `smoke.sh` is outside this change |
| No route test for rolled-up rows or for two subdomains | Important | accepted: both added |
| `load_summaries` takes untyped `**reductions` | Important | rejected: older than this branch, and the route test covers the call |
| `best_day` referrer is set before the small-host fold | Minor | noted: older than this branch, and the public model drops the field |
| Root README and comments describe the old rule | Minor | accepted: reworded |
| Plan status and this section unfilled | Minor | accepted |

## Reviews

- Whole-branch review (Opus): no code defect; root README row and a comment were stale, both fixed.
- Bug hunt (`/code-review medium`): no correctness bug. The build snapshot can hold old text until the rebuild
  that `deploy.yml` requests once the API is live.
- Security pass (Opus): no way found to get caller-chosen words into the public answer. The page path digits
  above were also found, and predate this branch.
- Review of the #1352 fix and the merge with `main` (Opus): no Critical or Important finding. Minor, all noted:
  a later year page built from comic reads or films must add its dates to `_public_dates`; a malformed stored
  range would fail this route as it already fails `/api/public/comics`; a private title's book can mark a public
  series' issue as held (older, and the public issue pages already follow that rule); a public non-game finish
  can name a year whose page is empty. The Gemini final was not re-run for a fix made after it.
