---
type: design
status: done
issue: 1104
pr: PRNUM
epic: 961
kind: refactor
mode: auto
---

# Backend arch: one audited safe_http.py (#1104)

Epic #961, story 6 of 22. Security-sensitive (outbound HTTP to owner- and store-supplied URLs; SSRF). High-risk
B-tier: Opus whole-branch review and a Gemini second opinion. Branched from #1103's branch (stacked on #1169 and
#1170; rebase when they land).

## Problem

Two modules each carry the SSRF guard: `intake/seed_image.py` (photo fetch; also the fit-check and `closet_product`
photos) and `closet_resolver.py` (product pages). The second imports the address rule and URL parser from the first
but has its own copy of host resolution, the URL pre-checks, the redirect loop and the capped body read. Two loops
drifting apart is how an SSRF hole appears, so the guard should live once, in `core/safe_http.py`, with each caller
keeping only its policy.

## Goal

A pure move of the guard. No protection is relaxed, no message to the owner changes, and no caller gains a
capability.

`core/safe_http.py` holds (names indicative; the implementer may adjust):

| Piece | From | Notes |
|---|---|---|
| `is_public_address` (was `_public`), `_globally_routable`, `_NAT64` | `seed_image.py` | the one address rule: global only; loopback, private, link-local, multicast, reserved, unspecified, NAT64 and IPv4-mapped-private refused |
| `parse_https_url`, `plain_https` | `seed_image.py` | backslash/space/control refused before parsing; `raw_host` ASCII and `_HOST_CHARS`; userinfo including the empty `https://@host` (#957) and any port but 443 refused |
| `resolve_addresses(host)` | `seed_image.resolve`, `closet_resolver.resolve_host` (duplicates) | `getaddrinfo(host, 443)`; failure -> a safe_http error |
| `check_https_url(url, resolver)` | the two `check_url` | https only, plain, host resolves, **every** address public; IP literals checked directly |
| `read_capped(response, max_bytes)` | the two body loops | refuses `Content-Encoding` other than identity, a declared `Content-Length` over the cap, and a streamed body over the cap |
| `fetch(...)`: the redirect loop | the two loops | each hop re-validated (`check_https_url`), the throttle waited per host, `MAX_REDIRECTS`, a missing or malformed `Location` refused, a per-caller `redirect_policy(current_url, next_url)` hook and an optional per-hop `before_request` hook; `httpx2` errors wrapped |
| `SafeHttpError(kind)` | | the callers map `kind` to their own sentences (`ImageFetchError`, `LinkError` codes) so every owner-visible string and every `LinkError.code` stays byte-identical |

What stays in the callers: `ImageFetchError` and its sentences; `LinkError` and its codes; the per-caller
redirect policy (`seed_image`: any public https host, every hop checked; `closet_resolver`: same site only, `www.`
ignored, robots re-read per hop, `own_site=False` for robots.txt itself); the status handling (`seed_image` refuses
non-200 and empty bodies and any content type but jpeg/png/webp; `closet_resolver` hands every status back); the
caps (6 MiB photos, 3 MiB pages); the throttles (3/s and 2/s); the deadlines (`asyncio.timeout` around the whole
fetch: 20 s each); `Accept: image/*` vs the page types; `Accept-Encoding: identity`; `robots.txt` handling; and the
client lifecycle. `seed_image` keeps registering `"seed_image"` in `http_pool` (pooled, cookies cleared,
`follow_redirects=False`); `closet_resolver` keeps its per-`Fetcher` client (`follow_redirects=False`,
`Accept-Encoding: identity`). Neither client may ever follow redirects itself.

The accepted residual risk (DNS is resolved once to check and again to connect; owner-only endpoints; the body is only
decoded as an image or parsed as page text) is kept and its note moves to `safe_http.py`'s docstring unchanged in
substance. Not in scope: pinning the connection, changing any cap or timeout, new protections.

## How "no protection lost" is proved

1. **Every existing SSRF test passes unmodified** apart from import paths and patch targets of moved names:
   `tests/test_intake_seed_image.py`, `tests/test_closet_resolver.py`, `tests/test_http_pool.py`,
   `tests/test_closet_fitcheck.py`, `tests/test_closet_product.py`, `tests/test_intake_link_routes.py`,
   `tests/test_intake_seed_routes.py`, including the `#957` empty-userinfo case. No assertion is weakened or deleted;
   the diff of every test file is reviewed line by line.
2. **New `tests/test_safe_http.py`** drives `core/safe_http.py` directly and shows each protection refusing its bad
   input, one test per row: non-https scheme; userinfo, empty userinfo (`https://@host`) and a port other than 443;
   backslash, space and control characters; a host that is not plain ASCII after IDNA; a name resolving to loopback,
   private, link-local, metadata (169.254.169.254), multicast, reserved, unspecified, NAT64 and IPv4-mapped-private
   addresses (IPv4 and IPv6, and "one bad address among good ones"); IP literals; a redirect to a private host, to
   http, and to a malformed target; a redirect with no `Location`; the redirect limit; a `redirect_policy` that
   refuses; the throttle being waited for each hop; `Content-Encoding: gzip` refused; a declared length over the cap; a
   streamed body over the cap with no declared length; and that neither shipped client follows redirects and both send
   `Accept-Encoding: identity`.
3. **A mutation check** for the high-risk rows: temporarily break each guard in `safe_http.py` (the all-addresses
   check, the per-hop re-check, the userinfo rule, the encoding refusal, the cap) and confirm a test fails; recorded in
   the plan's verification, nothing left in the code.
4. Standard evidence: `/openapi.json` byte-identical and the unauthenticated 211-route status fingerprint identical
   (docs enabled, scratch database); full backend suite (`nice -n 10`), ruff, pyright 0, `test_migrations.py`.
5. Opus whole-branch review, then Gemini (gemini-4-neon-high) on the final diff.

## Tasks

1. `core/safe_http.py` and `tests/test_safe_http.py` (written first, red against an empty module is fine).
2. `intake/seed_image.py` onto it, keeping its public names (`fetch_image`, `ImageFetchError`, `check_url`,
   `resolve`, the constants) so callers and tests keep importing them.
3. `closet_resolver.py` onto it (`Fetcher` keeps its shape: `client`, `resolver`, `throttle` for tests).
4. Docs: `core/README.md`, `backend/CLAUDE.md` lines naming `seed_image._public` and the two paths, and the
   `intake/README.md` if it names them.
5. Proofs.

## Verification

- `/openapi.json` byte-identical before and after (`cmp`), and the unauthenticated route status fingerprint identical
  (scratch database, no non-localhost connection).
- Targeted suites green after the review fixes: `test_safe_http.py`, `test_closet_robots_redirects.py` and the seven
  SSRF files (433 tests); ruff check and format clean; pyright 0. The full backend suite is CI's.
- Mutation check, re-run on the final `safe_http.py` (each guard broken in turn, nothing left in the code; number of
  tests that failed): all-addresses check 9; per-hop re-check 11; userinfo rule 10 (empty `@` form alone: 4); encoding
  refusal 7; streamed cap 1; declared-length cap 1; `redirect_policy` call 4; port rule 7. Every mutation is caught.
- `config.configure_logging` sets `httpx2` and `httpcore` (`QUIET_LOGGERS`) to WARNING, so the client's per-request
  lines (which carry URLs) stay out of the log; no test asserts the levels directly, but `test_logging.py` checks no
  query secret reaches the log at INFO.

## Review

Opus whole-branch review: three Minors, all applied: the `join_from` test now has an IDN case that tells the two
modes apart; `fetch` refuses a client that follows redirects; `core/README.md` credits both modules that had copies.
Opus re-review of the fix diff: ship; no protection relaxed. Its Low notes (the `InvalidURL` branch of
`closet_resolver` and the per-request `follow_redirects=False` keyword are not pinned by their own test) are left as
they are: the first is the old behaviour unchanged, the second is a second layer behind a guard that is tested.

## Second opinion

gemini-4-neon-high, conversation 4011c339-8998-444a-8323-e78762ff5431. Each claim checked against the code.

| Finding | Severity | Disposition |
|---|---|---|
| 1 `fetch` trusts the client not to follow redirects | Important | Confirmed (hardening): guard raises on such a client, and the request passes `follow_redirects=False`; test added |
| 2 `parsed.host` can raise `IDNAError` inside the error handler | Important | Confirmed (reproduced): `_shown_host` falls back to the ASCII host; tests for `unreachable` and `bad_request` |
| 3 `on_response` ValueError reported as `bad_request` | Important | Rejected as a behaviour change: the old `seed_image` wrapped its body read in the same try. Docstring corrected; the string-name unwrap in `closet_resolver` replaced by `isinstance` |
| 4 `original` kept on `unreachable` | Important | Confirmed (Minor in effect): dropped; only `bad_request` carries it |
| 5 robots redirect paths untested | Important | Confirmed: `test_closet_robots_redirects.py` |
| 6 several tests do not prove their claim | Important | Mostly confirmed: `_HOST_CHARS`-only case, chunk count, IDN `join_from`, missing `Location`, malformed-redirect kinds. One sub-claim differed: `\x00` in a redirect gives `unreachable`, not `invalid_url`; the test pins the real kind |
| 7 `isdigit` accepts Latin-1 digits | Minor | Confirmed (old behaviour): `isascii()` added |
| 8 import of `HostThrottle` from `physical_sources` | Minor | Confirmed: local `Protocol` |
| 9 `kind` is an unconstrained string | Minor | Rejected: callers add their own kinds through `precheck` and `redirect_policy`, and the fall-through sentences are the old ones |
| 10 shipped-client test reads `http_pool._specs` | Minor | Confirmed: uses `client_for`, pins `MAX_REDIRECTS` |

8 confirmed (finding 3 partly), 2 rejected (3 as a defect, 9).

