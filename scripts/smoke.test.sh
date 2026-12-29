#!/usr/bin/env bash
# Tests for the status privacy check in smoke.sh against a local stub server.
# No network beyond 127.0.0.1.
#
#   ./scripts/smoke.test.sh
#   SMOKE_SH=/path/to/other/smoke.sh ./scripts/smoke.test.sh
#
# The stub serves a valid /api/public/status and, at /snapshot/status.json,
# whatever the scenario put in $tmp/snap.type and $tmp/snap.body. Every other
# smoke.sh check fails against it; only the status privacy lines are asserted.
set -u

here="$(cd "$(dirname "$0")" && pwd)"
smoke="${SMOKE_SH:-$here/smoke.sh}"
tmp="$(mktemp -d)"
server_pid=""
cleanup() {
  if [ -n "$server_pid" ]; then
    kill "$server_pid" 2>/dev/null
    wait "$server_pid" 2>/dev/null
  fi
  rm -rf "$tmp"
}
trap cleanup EXIT

cat >"$tmp/stub.py" <<'PY'
import http.server, os, sys

d = os.environ["STUB_DIR"]
STATUS = b'{"listings":1,"platforms":2,"refreshed_at":"2026-01-01T00:00:00Z","stores_watched":3,"titles":4}'

class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/api/public/status":
            kind, body = "application/json", STATUS
        elif self.path == "/api/public/queue":
            kind = "application/json"
            try:
                body = open(d + "/queue.body", "rb").read()
            except FileNotFoundError:
                body = b'{"entries":[]}'
        elif self.path == "/shelf/closet":
            kind = "text/html"
            try:
                body = open(d + "/closet.body", "rb").read()
            except FileNotFoundError:
                body = b"<title>Joey Haas</title>"
        elif self.path == "/snapshot/status.json":
            kind = open(d + "/snap.type").read().strip()
            body = open(d + "/snap.body", "rb").read()
        else:
            kind, body = "text/plain", b"not found"
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass

s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
open(d + "/port", "w").write(str(s.server_address[1]))
s.serve_forever()
PY

STUB_DIR="$tmp" python3 "$tmp/stub.py" &
server_pid=$!
for _ in $(seq 1 50); do
  [ -s "$tmp/port" ] && break
  sleep 0.1
done
port="$(cat "$tmp/port" 2>/dev/null)"
if [ -z "$port" ]; then
  echo "FAIL  stub server did not start"
  exit 1
fi
url="http://127.0.0.1:$port"

failures=0
snap_line="public status (snapshot) exposes no private fields"
api_line="public status (API) exposes no private fields"

# run_smoke <scenario>: smoke.sh output into $tmp/out.<scenario>
run_smoke() {
  "$smoke" "$url" "$url" >"$tmp/out.$1" 2>&1 || true
}

# expect <scenario> <line> <STATUS>: the named line has that status and no other.
expect() {
  local scenario="$1" line="$2" want="$3" got
  got="$(grep -F "$line" "$tmp/out.$scenario" | awk '{print $1}' | tr '\n' ' ')"
  got="${got% }"
  if [ "$got" = "$want" ]; then
    echo "ok    $scenario: $line -> $want"
  else
    echo "FAIL  $scenario: $line -> want '$want', got '${got:-no line}'"
    failures=$((failures + 1))
  fi
}

# 1. The SPA fallback page, served for a missing file. The quoted "id" in an
# attribute value is what the old pattern (no trailing colon) matched.
echo 'text/html; charset=utf-8' >"$tmp/snap.type"
echo '<!doctype html><div id="root" data-key="id"></div>' >"$tmp/snap.body"
run_smoke html
expect html "$snap_line" WARN
expect html "$api_line" PASS

# 2. JSON that holds a forbidden key.
echo 'application/json' >"$tmp/snap.type"
echo '{"price": 1, "titles": 4}' >"$tmp/snap.body"
run_smoke forbidden
expect forbidden "$snap_line" FAIL
expect forbidden "$api_line" PASS

# 3. Clean JSON.
echo 'application/json' >"$tmp/snap.type"
echo '{"listings":1,"platforms":2,"refreshed_at":"x","stores_watched":3,"titles":4}' >"$tmp/snap.body"
run_smoke clean
expect clean "$snap_line" PASS
expect clean "$api_line" PASS

# 4. JSON with "id" as a key: the NEXT_FORBIDDEN suffix must catch it.
echo 'application/json' >"$tmp/snap.type"
echo '{"id":1,"count":2}' >"$tmp/snap.body"
run_smoke idkey
expect idkey "$snap_line" FAIL
expect idkey "$api_line" PASS

# 5. JSON where "id" appears only as a value: not a key, must pass.
echo 'application/json' >"$tmp/snap.type"
echo '{"label":"id","listings":1}' >"$tmp/snap.body"
run_smoke idvalue
expect idvalue "$snap_line" PASS
expect idvalue "$api_line" PASS

# 6. The public queue body: a clean one passes, each private key fails.
queue_pass="public queue exposes no private fields"
echo '{"entries":[{"title":"Dune","year":2021,"poster_url":null,"media_type":"film","state":"up_next"}]}' >"$tmp/queue.body"
run_smoke queueclean
expect queueclean "$queue_pass" PASS
for key in services reason score minutes slots_used tmdb_id season episode episodes built_at id; do
  echo "{\"entries\":[{\"title\":\"Dune\",\"$key\":1}]}" >"$tmp/queue.body"
  run_smoke "queue$key"
  expect "queue$key" "$queue_pass" FAIL
done
echo '{"entries":[{"title":"id","state":"up_next"}]}' >"$tmp/queue.body"
run_smoke queuevalue
expect queuevalue "$queue_pass" PASS
rm -f "$tmp/queue.body"

# 7. The closet sandbox's prerendered title (#1299): its own passes, the
# shell's (no file, or no rewrite) fails.
closet_line="GET /shelf/closet has its own prerendered title"
echo '<title>Try the closet · My Shelf</title>' >"$tmp/closet.body"
run_smoke closetown
expect closetown "$closet_line" PASS
rm -f "$tmp/closet.body"
run_smoke closetshell
expect closetshell "$closet_line" FAIL

if [ "$failures" -gt 0 ]; then
  echo "$failures assertion(s) failed"
  exit 1
fi
echo "all smoke tests passed"
