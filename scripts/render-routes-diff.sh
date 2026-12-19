#!/usr/bin/env bash
# Compare the static site's live Render routes with render.yaml's `routes:`.
#
#   ./scripts/render-routes-diff.sh
#
# Render's blueprint sync never removes a route, so a rewrite dropped from
# render.yaml keeps serving. This lists the difference and changes nothing: it
# only issues GET requests and never deletes a route. Reads RENDER_API_KEY from
# the environment; the key is never written anywhere.
# Exit 0 = same, 1 = differ, 2 = could not read either side.
#
# A route is the triple (type, source, destination); priority and id are
# ignored. Live-only lines carry the Render route id.
# Test hooks: RENDER_YAML (file to read), ROUTES_LIMIT (page size, default 100).
set -u

SERVICE_ID="srv-da3u2m8ae00c73983rt0" # joey-haas-dev static site
here="$(cd "$(dirname "$0")" && pwd)"
YAML="${RENDER_YAML:-$here/../render.yaml}"
LIMIT="${ROUTES_LIMIT:-100}"

if [ -z "${RENDER_API_KEY:-}" ]; then
  echo "RENDER_API_KEY is not set" >&2
  exit 2
fi
case "$LIMIT" in '' | *[!0-9]*) echo "ROUTES_LIMIT must be a number" >&2; exit 2 ;; esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# File side: the static service's routes, one "type<TAB>source<TAB>destination" per line.
python3 - "$YAML" >"$tmp/file.tsv" <<'PY' || { echo "could not read the static service's routes from $YAML" >&2; exit 2; }
import re, sys

lines = open(sys.argv[1]).read().splitlines()
services, cur = [], None
for ln in lines:
    if re.match(r"^  - ", ln):          # a new item of the top-level services list
        cur = []
        services.append(cur)
    if cur is not None:
        cur.append(ln)

def scalar(s):
    s = s.strip()
    if len(s) >= 2 and s[0] == s[-1] and s[0] in "\"'":
        return s[1:-1]
    return s.split(" #")[0].strip()

for svc in services:
    if not any(re.match(r"^    runtime:\s*static\s*$", l) for l in svc):
        continue
    routes, in_block, item = [], False, None
    for l in svc:
        if re.match(r"^    routes:\s*$", l):
            in_block = True
            continue
        if not l.strip() or l.strip().startswith("#"):
            continue
        if in_block and re.match(r"^    \S", l):   # next key of the service
            break
        if not in_block:
            continue
        m = re.match(r"^\s*(- )?(type|source|destination):\s*(.*)$", l)
        if not m:
            continue
        if m.group(1):
            item = {}
            routes.append(item)
        if item is not None:
            item[m.group(2)] = scalar(m.group(3))
    if not routes:
        sys.exit(1)
    for r in routes:
        if not all(k in r for k in ("type", "source", "destination")):
            sys.exit(1)
        print("\t".join((r["type"], r["source"], r["destination"])))
    sys.exit(0)
sys.exit(1)
PY

# Live side: follow the cursor of the last entry while a page is full.
: >"$tmp/live.jsonl"
cursor=""
while :; do
  url="https://api.render.com/v1/services/$SERVICE_ID/routes?limit=$LIMIT"
  [ -n "$cursor" ] && url="$url&cursor=$cursor"
  body="$(curl -s -m 60 -H "Authorization: Bearer $RENDER_API_KEY" -H "Accept: application/json" -w $'\n%{http_code}' "$url")" || { echo "request failed" >&2; exit 2; }
  code="${body##*$'\n'}"
  json="${body%$'\n'*}"
  if [ "$code" != "200" ]; then
    echo "Render answered HTTP $code" >&2
    exit 2
  fi
  printf '%s' "$json" >"$tmp/page.json"
  # Prints "<entries> <last cursor>" and appends the entries as JSON lines.
  info="$(python3 - "$tmp/page.json" "$tmp/live.jsonl" <<'PY'
import json, sys
page = json.load(open(sys.argv[1]))
if not isinstance(page, list):
    sys.exit(1)
with open(sys.argv[2], "a") as out:
    for e in page:
        r = e["route"]
        out.write(json.dumps([r["type"], r["source"], r["destination"], r["id"]]) + "\n")
print(len(page), page[-1]["cursor"] if page else "")
PY
)" || { echo "could not read Render's answer" >&2; exit 2; }
  n="${info%% *}"
  cursor="${info#* }"
  if [ "$n" -lt "$LIMIT" ] || [ -z "$cursor" ]; then break; fi
done

python3 - "$tmp/file.tsv" "$tmp/live.jsonl" <<'PY'
import json, sys

file_routes = [tuple(l.rstrip("\n").split("\t")) for l in open(sys.argv[1]) if l.strip()]
live = [json.loads(l) for l in open(sys.argv[2]) if l.strip()]
live_keys = {tuple(r[:3]) for r in live}
file_keys = set(file_routes)

live_only = [r for r in live if tuple(r[:3]) not in file_keys]
file_only = [r for r in file_routes if r not in live_keys]

if live_only:
    print("live but not in render.yaml (delete in the dashboard or API only with Joey's OK):")
    for t, s, d, i in live_only:
        print(f"  {i}  {t} {s} -> {d}")
if file_only:
    print("in render.yaml but not live:")
    for t, s, d in file_only:
        print(f"  {t} {s} -> {d}")
print(f"{len(live)} live, {len(file_routes)} in render.yaml, "
      f"{len(live_only)} live-only, {len(file_only)} file-only", file=sys.stderr)
sys.exit(1 if live_only or file_only else 0)
PY
