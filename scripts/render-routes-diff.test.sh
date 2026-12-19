#!/usr/bin/env bash
# Tests for render-routes-diff.sh against a fake `curl`. No network, no Render.
#
#   ./scripts/render-routes-diff.test.sh
#
# The fake serves fixture pages from $FAKE_DIR: page-first.json for a request
# with no cursor, page-<cursor>.json otherwise; `code` holds the HTTP status
# (default 200). Every call's arguments are appended to $FAKE_DIR/calls.
set -u

here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fails=0

mkdir -p "$tmp/bin"
cat >"$tmp/bin/curl" <<'FAKE'
#!/usr/bin/env bash
d="$FAKE_DIR"
echo "curl $*" >>"$d/calls"
url=""
for a in "$@"; do url="$a"; done
cursor="$(printf '%s' "$url" | sed -n 's/.*[?&]cursor=\([^&]*\).*/\1/p')"
f="$d/page-${cursor:-first}.json"
[ -e "$f" ] || f="$d/page-empty.json"
cat "$f" 2>/dev/null || printf '[]'
printf '\n%s' "$(cat "$d/code" 2>/dev/null || echo 200)"
FAKE
chmod +x "$tmp/bin/curl"

# The fixture render.yaml: a static service with three routes, plus an API
# service whose own `routes:`-free block must be ignored.
cat >"$tmp/render.yaml" <<'YAML'
services:
  - type: web
    name: site
    runtime: static
    staticPublishPath: dist
    # a comment inside the block
    routes:
      - type: rewrite
        source: /about
        destination: /about/index.html
      - type: redirect
        source: /old
        destination: /new
    # comment between items, at column 4 as in render.yaml
      - type: rewrite
        source: /*
        destination: /index.html
    headers:
      - path: /*
        name: X-Frame-Options
        value: DENY
  - type: web
    name: api
    runtime: python
    envVars:
      - key: X
        value: y
YAML

route() { # id type source destination cursor
  printf '{"cursor":"%s","route":{"id":"%s","type":"%s","source":"%s","destination":"%s","priority":0}}' "$5" "$1" "$2" "$3" "$4"
}
A="$(route rt-a rewrite /about /about/index.html ca)"
B="$(route rt-b redirect /old /new cb)"
C="$(route rt-c rewrite '/*' /index.html cc)"
STALE="$(route rt-stale rewrite /kitchen /kitchen/index.html cs)"

run() { # extra env assignments via the environment; prints the exit code
  PATH="$tmp/bin:$PATH" RENDER_YAML="$tmp/render.yaml" "$here/render-routes-diff.sh" "$@" 2>"$FAKE_DIR/err" >"$FAKE_DIR/out"
  echo $?
}
fresh() { export FAKE_DIR="$tmp/$1"; rm -rf "$FAKE_DIR"; mkdir -p "$FAKE_DIR"; : >"$FAKE_DIR/calls"; export RENDER_API_KEY="secret-key-123"; unset ROUTES_LIMIT; }
check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi
}

# 1. Identical: exit 0, nothing listed.
fresh t1; printf '[%s,%s,%s]' "$A" "$B" "$C" >"$FAKE_DIR/page-first.json"
check "identical exits 0" 0 "$(run)"
check "identical lists no route lines" 0 "$(grep -c '^  ' "$FAKE_DIR/out")"
check "summary on stderr" 1 "$(grep -c '3 live, 3 in render.yaml' "$FAKE_DIR/err")"
check "request is for the static service" 1 "$(grep -c 'services/srv-da3u2m8ae00c73983rt0/routes' "$FAKE_DIR/calls")"
check "the key is not printed" 0 "$(cat "$FAKE_DIR/out" "$FAKE_DIR/err" | grep -c 'secret-key-123')"

# 2. Live-only route: exit 1, printed with its Render id.
fresh t2; printf '[%s,%s,%s,%s]' "$A" "$B" "$C" "$STALE" >"$FAKE_DIR/page-first.json"
check "live-only exits 1" 1 "$(run)"
check "live-only line has the route id" 1 "$(grep -c 'rt-stale.*/kitchen' "$FAKE_DIR/out")"
check "live-only section named" 1 "$(grep -c 'live but not in render.yaml' "$FAKE_DIR/out")"

# 3. File-only route.
fresh t3; printf '[%s,%s]' "$A" "$B" >"$FAKE_DIR/page-first.json"
check "file-only exits 1" 1 "$(run)"
check "file-only line printed" 1 "$(grep -c 'rewrite /\*' "$FAKE_DIR/out")"
check "file-only section named" 1 "$(grep -c 'in render.yaml but not live' "$FAKE_DIR/out")"

# 4. Both directions, and a changed destination counts as a different route.
fresh t4; D="$(route rt-d rewrite /about /about/other.html cd)"
printf '[%s,%s,%s]' "$D" "$B" "$C" >"$FAKE_DIR/page-first.json"
check "changed destination exits 1" 1 "$(run)"
check "live side shows the changed route" 1 "$(grep -c 'rt-d.*other.html' "$FAKE_DIR/out")"
check "file side shows the file route" 1 "$(grep -c '/about/index.html' "$FAKE_DIR/out")"

# 5. Pagination: limit 2, so a full first page means ask again with its last cursor.
fresh t5; export ROUTES_LIMIT=2
printf '[%s,%s]' "$A" "$B" >"$FAKE_DIR/page-first.json"
printf '[%s]' "$C" >"$FAKE_DIR/page-cb.json"
check "two pages, same set, exit 0" 0 "$(run)"
check "second page asked with the last cursor" 1 "$(grep -c 'cursor=cb' "$FAKE_DIR/calls")"
check "exactly two requests" 2 "$(grep -c '^curl' "$FAKE_DIR/calls")"
fresh t5b; export ROUTES_LIMIT=2
printf '[%s,%s]' "$A" "$B" >"$FAKE_DIR/page-first.json"
printf '[%s,%s]' "$C" "$STALE" >"$FAKE_DIR/page-cb.json"
printf '[]' >"$FAKE_DIR/page-cs.json"
check "full last page asks once more" 1 "$(run)"
check "third page asked" 1 "$(grep -c 'cursor=cs' "$FAKE_DIR/calls")"
unset ROUTES_LIMIT

# 6. Unreadable: HTTP error, missing key, bad render.yaml.
fresh t6; echo 401 >"$FAKE_DIR/code"; printf '{"message":"Unauthorized"}' >"$FAKE_DIR/page-first.json"
check "HTTP error exits 2" 2 "$(run)"
fresh t7; unset RENDER_API_KEY; printf '[%s]' "$A" >"$FAKE_DIR/page-first.json"
check "missing key exits 2" 2 "$(run)"
check "missing key makes no request" 0 "$(grep -c '^curl' "$FAKE_DIR/calls")"
fresh t8; printf 'not: [valid' >"$FAKE_DIR/page-first.json"
check "unparseable JSON exits 2" 2 "$(run)"
fresh t9; printf '[%s]' "$A" >"$FAKE_DIR/page-first.json"
check "no static service in render.yaml exits 2" 2 "$(PATH="$tmp/bin:$PATH" RENDER_YAML=/dev/null "$here/render-routes-diff.sh" >/dev/null 2>&1; echo $?)"

# 7. GET only: the script and every request it made.
for w in '-X' '--request' 'POST' 'PATCH' 'PUT' 'DELETE'; do
  check "script has no $w" 0 "$(grep -c -e "$w" "$here/render-routes-diff.sh")"
done
fresh t10; printf '[%s,%s,%s]' "$A" "$B" "$C" >"$FAKE_DIR/page-first.json"; run >/dev/null
check "no request used a method flag" 0 "$(grep -c -E -e ' -X|--request|--data| -d ' "$FAKE_DIR/calls")"

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
