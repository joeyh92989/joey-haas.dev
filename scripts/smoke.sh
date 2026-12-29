#!/usr/bin/env bash
# Smoke test for the deployed personal site.
#
# Usage:
#   ./scripts/smoke.sh [SITE_URL] [API_URL]
#
# Defaults to the production Render URLs. Prints one line per check and exits
# non-zero if any check fails.
#
# The API runs on Render's free tier and spins down after ~15 minutes idle, so
# the health check allows a generous timeout to absorb a cold start.

set -uo pipefail

# Default to the custom domain: that is what visitors actually load, and it is
# the pair that exercises the CORS and cookie configuration end to end.
SITE_URL="${1:-https://joey-haas.dev}"
API_URL="${2:-https://api.joey-haas.dev}"

pass=0
fail=0

report_pass() {
  printf 'PASS  %-42s %s\n' "$1" "$2"
  pass=$((pass + 1))
}

report_fail() {
  printf 'FAIL  %-42s %s\n' "$1" "$2"
  fail=$((fail + 1))
}

warn=0

report_warn() {
  printf 'WARN  %-42s %s\n' "$1" "$2"
  warn=$((warn + 1))
}

check_equals() {
  local name="$1" actual="$2" expected="$3"
  if [ "$actual" = "$expected" ]; then
    report_pass "$name" "$actual"
  else
    report_fail "$name" "expected '$expected', got '$actual'"
  fi
}

http_status() {
  curl -s -o /dev/null -w '%{http_code}' -m 90 "$1"
}

echo "Site: $SITE_URL"
echo "API:  $API_URL"
echo

check_equals "GET /" "$(http_status "$SITE_URL/")" "200"

# Deep links are the check that matters most: they prove the static host's SPA
# rewrite serves index.html on non-root paths. Without it, client-side routing
# breaks on refresh — and local dev will not reveal the problem, because Vite's
# dev server handles unknown paths differently than a CDN does.
check_equals "GET /about (deep link)" "$(http_status "$SITE_URL/about")" "200"
check_equals "GET /projects (deep link)" "$(http_status "$SITE_URL/projects")" "200"
check_equals "GET /nonsense-path (SPA 404)" "$(http_status "$SITE_URL/nonsense-path")" "200"

# NOTE: a plain "GET /<route> returns 200" check would be worthless here. The
# SPA rewrite serves index.html for every unmatched path, so any URL returns
# 200 whether or not the route exists; the /nonsense-path check above already
# proves the rewrite works.
#
# Feeds are different: a feed is a real file in dist/, and Render skips
# rewrite rules for paths where a resource exists. So its content type
# distinguishes a genuinely served feed from the SPA fallback.
#
# The client-side /spine* and /collection redirects to /shelf* are verified in
# the browser after deploy, not here.

# The removed Blog and TIL sections redirect home (render.yaml). curl does not
# follow the redirect, so the status and Location are the check. One old deep
# path per section too: the rules are per slug, not a prefix.
for gone in /blog /til /blog/how-my-shelf-works /til/render-rewrites-need-the-slash; do
  gone_resp="$(curl -s -o /dev/null -m 90 -w '%{http_code} %{redirect_url}' "$SITE_URL$gone")"
  case "$gone_resp" in
    "301 $SITE_URL/") report_pass "GET $gone redirects home" "$gone_resp" ;;
    *) report_fail "GET $gone redirects home" "got '$gone_resp', want '301 $SITE_URL/'" ;;
  esac
done

# The shelf's feed is a real file at both its URL and the pre-rename one,
# which is in subscribers' readers; neither may fall to the SPA.
for shelf_feed in /shelf/feed.xml /spine/feed.xml; do
  shelf_feed_type="$(curl -s -o /dev/null -m 90 -w '%{content_type}' "$SITE_URL$shelf_feed")"
  case "$shelf_feed_type" in
    *xml*) report_pass "$shelf_feed served as XML" "$shelf_feed_type" ;;
    *) report_fail "$shelf_feed served as XML" "got '$shelf_feed_type' — likely the SPA fallback" ;;
  esac
done

# The site search index (frontend/scripts/build-search-index.mjs) is a real
# file in dist/ too; served as HTML it is the SPA fallback, and the dialog
# would search pages only.
search_type="$(curl -s -o /dev/null -m 90 -w '%{http_code} %{content_type}' "$SITE_URL/search-index.json")"
case "$search_type" in
  "200 "*json*) report_pass "search-index.json served as JSON" "$search_type" ;;
  *) report_fail "search-index.json served as JSON" "got '$search_type' — likely missing from the build" ;;
esac

# Prerendered heads (frontend/scripts/prerender.mjs): each public route is a
# real file whose <title> is its own, which the SPA fallback's never is. This
# is also what a link preview reads. An empty title here most likely means
# Render began redirecting /about to /about/ (curl does not follow it).
about_title="$(curl -s -m 90 "$SITE_URL/about" | grep -o '<title>[^<]*</title>')"
check_equals "GET /about has its own prerendered title" "$about_title" "<title>About · Joey Haas</title>"
now_title="$(curl -s -m 90 "$SITE_URL/now" | grep -o '<title>[^<]*</title>')"
check_equals "GET /now has its own prerendered title" "$now_title" "<title>Now · Joey Haas</title>"
next_title="$(curl -s -m 90 "$SITE_URL/shelf/next" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/next has its own prerendered title" "$next_title" "<title>What’s next · My Shelf</title>"
games_title="$(curl -s -m 90 "$SITE_URL/shelf/games" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/games has its own prerendered title" "$games_title" "<title>Games · My Shelf</title>"
lists_title="$(curl -s -m 90 "$SITE_URL/shelf/lists" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/lists has its own prerendered title" "$lists_title" "<title>Lists · My Shelf</title>"
taste_title="$(curl -s -m 90 "$SITE_URL/shelf/taste" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/taste has its own prerendered title" "$taste_title" "<title>Taste Match · My Shelf</title>"
watched_title="$(curl -s -m 90 "$SITE_URL/shelf/watched" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/watched has its own prerendered title" "$watched_title" "<title>Watched · My Shelf</title>"
queue_title="$(curl -s -m 90 "$SITE_URL/shelf/queue" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/queue has its own prerendered title" "$queue_title" "<title>This week · My Shelf</title>"
closet_title="$(curl -s -m 90 "$SITE_URL/shelf/closet" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/closet has its own prerendered title" "$closet_title" "<title>Try the closet · My Shelf</title>"
# IndieWeb identity (#866): parsers that run no JS read the served HTML, so
# the h-card and the rel="me" links must be in the prerendered file itself.
home_html="$(curl -s -m 90 "$SITE_URL/")"
home_mf="$(printf '%s' "$home_html" | grep -c -e '<div class="h-card" hidden>' -e '<link rel="me" href="https://github.com/')"
check_equals "GET / serves its h-card and rel=me links without JS" "$home_mf" "2"
shelf3d_title="$(curl -s -m 90 "$SITE_URL/shelf/3d" | grep -o '<title>[^<]*</title>')"
check_equals "GET /shelf/3d has its own prerendered title" "$shelf3d_title" "<title>3D shelf · My Shelf</title>"
stats_title="$(curl -s -m 90 "$SITE_URL/stats" | grep -o '<title>[^<]*</title>')"
check_equals "GET /stats has its own prerendered title" "$stats_title" "<title>Stats · Joey Haas</title>"
daily_title="$(curl -s -m 90 "$SITE_URL/daily" | grep -o '<title>[^<]*</title>')"
check_equals "GET /daily has its own prerendered title" "$daily_title" "<title>Daily game · My Shelf</title>"
# Kitchen is hidden behind `enabled` in kitchen.js (#1262); read the flag from
# the source so this check follows it.
kitchen_flag="$(grep -E '^[[:space:]]*enabled:' "$(dirname "$0")/../frontend/src/content/kitchen.js" | head -n 1 | grep -o 'true\|false')"
if [ "$kitchen_flag" = "true" ]; then
  kitchen_title="$(curl -s -m 90 "$SITE_URL/kitchen" | grep -o '<title>[^<]*</title>')"
  check_equals "GET /kitchen has its own prerendered title" "$kitchen_title" "<title>Kitchen · Joey Haas</title>"
  # A recipe page (#1057) is prerendered at its slash form only, on the
  # catch-all like an item page. The sitemap names the recipes this build wrote;
  # take the first one's path, so a renamed recipe needs no change here.
  recipe_path="$(curl -s -m 90 "$SITE_URL/sitemap.xml" | grep -o '<loc>[^<]*/kitchen/[^</]\{1,\}/</loc>' | head -n 1 | sed -E 's#^<loc>https?://[^/]+##; s#</loc>$##')"
  if [ -n "$recipe_path" ]; then
    recipe_page="$(curl -s -m 90 "$SITE_URL$recipe_path")"
    recipe_title="$(printf '%s' "$recipe_page" | grep -o '<title>[^<]*</title>')"
    case "$recipe_title" in
      "<title>"?*" · Kitchen · Joey Haas</title>")
        report_pass "GET /kitchen/<slug>/ has its own prerendered title" "$recipe_title" ;;
      *) report_fail "GET /kitchen/<slug>/ has its own prerendered title" "expected '<title>… · Kitchen · Joey Haas</title>' at $recipe_path, got '$recipe_title'" ;;
    esac
    check_equals "GET /kitchen/<slug>/ has a slash canonical" \
      "$(printf '%s' "$recipe_page" | grep -o '<link rel="canonical"[^>]*>')" \
      "<link rel=\"canonical\" href=\"$SITE_URL$recipe_path\" />"
  else
    report_fail "sitemap lists a recipe page" "no /kitchen/<slug>/ in $SITE_URL/sitemap.xml"
  fi
else
  kitchen_sitemap_xml="$(curl -s -m 90 "$SITE_URL/sitemap.xml")"
  if [ -z "$kitchen_sitemap_xml" ]; then
    report_fail "sitemap has no /kitchen (hidden)" "empty response from $SITE_URL/sitemap.xml"
  else
    check_equals "sitemap has no /kitchen (hidden)" "$(printf '%s' "$kitchen_sitemap_xml" | grep -c '/kitchen')" "0"
  fi
  # The static host answers an unknown path with the shell (the prerendered
  # home head), so a hidden /kitchen serves the home title.
  kitchen_title="$(curl -s -m 90 "$SITE_URL/kitchen" | grep -o '<title>[^<]*</title>')"
  check_equals "GET /kitchen serves the shell title (hidden)" "$kitchen_title" "<title>Joey Haas · Senior software engineer, Denver</title>"
fi
# The pre-rename URL keeps its preview, with the canonical on /shelf.
check_equals "GET /spine/next (legacy) has a /shelf canonical" \
  "$(curl -s -m 90 "$SITE_URL/spine/next" | grep -o '<link rel="canonical"[^>]*>')" \
  "<link rel=\"canonical\" href=\"$SITE_URL/shelf/next\" />"

# Item, year and month pages are prerendered too, but Render serves them only
# at the slash form (/shelf/<slug>/), which every link, canonical URL and
# sitemap entry uses (frontend/src/lib/spinePaths.js). A redirect from the
# bare form loops on Render, so there is none: the bare form stays the SPA.
# A slash path with no file (an item newer than the build) must fall through
# to the SPA shell, not an empty 200.
# An item page lives at its slug (#479); the snapshot of a build that predates
# slugs has none, and then the id is the page. The id form of a slugged item
# stays prerendered for old shared links, its canonical the slug page.
if command -v jq > /dev/null; then
  snapshot_items="$(curl -s -m 90 "$SITE_URL/snapshot/items.json")"
  first_id="$(printf '%s' "$snapshot_items" | jq -r '[.[] | select(.id != null and .title)][0].id // empty' 2>/dev/null)"
  first_title="$(printf '%s' "$snapshot_items" | jq -r '[.[] | select(.id != null and .title)][0].title // empty | gsub("&"; "&amp;") | gsub("<"; "&lt;") | gsub(">"; "&gt;") | gsub("\""; "&quot;")' 2>/dev/null)"
  first_slug="$(printf '%s' "$snapshot_items" | jq -r '[.[] | select(.id != null and .title)][0].slug // empty' 2>/dev/null)"
  first_key="${first_slug:-$first_id}"
  if [ -n "$first_id" ]; then
    item_page="$(curl -s -m 90 "$SITE_URL/shelf/$first_key/")"
    # A title shared by several series is qualified (year, platform, creator
    # or a short id: prerender-lib), so the page's title is the item's name,
    # optionally followed by " (qualifier)", then " · My Shelf".
    item_title="$(printf '%s' "$item_page" | grep -o '<title>[^<]*</title>')"
    case "$item_title" in
      "<title>$first_title · My Shelf</title>"|"<title>$first_title ("*") · My Shelf</title>")
        report_pass "GET /shelf/<slug>/ has its own prerendered title" "$item_title" ;;
      *) report_fail "GET /shelf/<slug>/ has its own prerendered title" "expected '<title>$first_title[ (qualifier)] · My Shelf</title>', got '$item_title'" ;;
    esac
    check_equals "GET /shelf/<slug>/ has a slash canonical" \
      "$(printf '%s' "$item_page" | grep -o '<link rel="canonical"[^>]*>')" \
      "<link rel=\"canonical\" href=\"$SITE_URL/shelf/$first_key/\" />"
    if [ -n "$first_slug" ]; then
      check_equals "GET /shelf/<id>/ (old link) has the slug canonical" \
        "$(curl -s -m 90 "$SITE_URL/shelf/$first_id/" | grep -o '<link rel="canonical"[^>]*>')" \
        "<link rel=\"canonical\" href=\"$SITE_URL/shelf/$first_slug/\" />"
    fi
    check_equals "GET /spine/<id>/ (legacy) has a /shelf canonical" \
      "$(curl -s -m 90 "$SITE_URL/spine/$first_id/" | grep -o '<link rel="canonical"[^>]*>')" \
      "<link rel=\"canonical\" href=\"$SITE_URL/shelf/$first_key/\" />"
  else
    report_fail "snapshot has an item" "no id in $SITE_URL/snapshot/items.json"
  fi
  finish_year="$(printf '%s' "$snapshot_items" | jq -r '[.[] | select(.type == "game" and (.wanted | not)) | .finished_at // empty | select(test("^[0-9]{4}-"))] | max // empty | .[0:4]' 2>/dev/null)"
  if [ -n "$finish_year" ]; then
    check_equals "GET /shelf/year/<year>/ has its own prerendered title" \
      "$(curl -s -m 90 "$SITE_URL/shelf/year/$finish_year/" | grep -o '<title>[^<]*</title>')" \
      "<title>$finish_year in review · My Shelf</title>"
  fi
else
  report_warn "jq missing" "item and year head checks skipped"
fi
unknown_slash="$(curl -s -m 90 -w '\n%{http_code}' "$SITE_URL/shelf/00000000-0000-0000-0000-000000000000/")"
if [ "$(printf '%s' "$unknown_slash" | tail -n 1)" = "200" ] && printf '%s' "$unknown_slash" | grep -q '<div id="root">'; then
  report_pass "GET /shelf/<unknown>/ falls through to the SPA" "200 with the app shell"
else
  report_fail "GET /shelf/<unknown>/ falls through to the SPA" \
    "got $(printf '%s' "$unknown_slash" | tail -n 1), or no app shell"
fi

robots_body="$(curl -s -m 90 "$SITE_URL/robots.txt")"
if printf '%s' "$robots_body" | grep -q '^Disallow: /admin'; then
  report_pass "robots.txt disallows /admin" "served as a file, not the SPA"
else
  report_fail "robots.txt disallows /admin" "missing; likely the SPA fallback"
fi
sitemap_type="$(curl -s -o /dev/null -m 90 -w '%{content_type}' "$SITE_URL/sitemap.xml")"
case "$sitemap_type" in
  *xml*) report_pass "sitemap.xml served as XML" "$sitemap_type" ;;
  *) report_fail "sitemap.xml served as XML" "got '$sitemap_type' — likely the SPA fallback" ;;
esac

# Like feed.xml, resume.pdf is a real file in dist/ rather than a route, so the
# content type is what distinguishes a served file from the SPA fallback: the
# rewrite would return index.html with a 200 if the asset were missing.
resume_type="$(curl -s -o /dev/null -m 90 -w '%{content_type}' "$SITE_URL/resume.pdf")"
case "$resume_type" in
  *pdf*) report_pass "resume.pdf served as PDF" "$resume_type" ;;
  *) report_fail "resume.pdf served as PDF" "got '$resume_type' — likely the SPA fallback" ;;
esac

check_equals "GET /api/health" "$(curl -s -m 90 "$API_URL/api/health")" '{"status":"ok"}'

# The deploy workflow polls this to learn which commit is live. Render sets
# RENDER_GIT_COMMIT on every build; "unknown" means it did not, and a deploy
# could then never be confirmed.
version_commit="$(curl -s -m 90 "$API_URL/api/version" | sed -n 's/.*"commit":"\([^"]*\)".*/\1/p')"
case "$version_commit" in
  [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) report_pass "GET /api/version names the built commit" "$version_commit" ;;
  *) report_fail "GET /api/version names the built commit" "got '$version_commit'" ;;
esac

check_equals "GET /api/auth/me unauthenticated" "$(http_status "$API_URL/api/auth/me")" "401"

# The OpenAPI schema lists every admin and job route; production serves none
# of it (config.docs_enabled).
for docs_path in /docs /redoc /openapi.json; do
  check_equals "GET $docs_path is off" "$(http_status "$API_URL$docs_path")" "404"
done

# The local-only test sign-in (backend/e2e_login.py) must not exist here. A 404
# means E2E_TEST_LOGIN is off; anything else is an auth bypass in production.
check_equals "POST /api/auth/test-login absent" \
  "$(curl -s -o /dev/null -w '%{http_code}' -m 90 -X POST "$API_URL/api/auth/test-login")" "404"

check_equals "GET /api/items unauthenticated" \
  "$(http_status "$API_URL/api/items")" "401"

check_equals "POST /api/items unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' -d '{}' "$API_URL/api/items")" \
  "401"

# 401 rather than 404: authentication is checked before existence, so an
# unauthenticated caller cannot learn whether an id exists by guessing at them.
check_equals "GET /api/items/{id} unauthenticated is 401 not 404" \
  "$(http_status "$API_URL/api/items/00000000-0000-0000-0000-000000000000")" \
  "401"

# The collection page edits and deletes items, which are not simple requests:
# the browser sends a CORS preflight first. When allow_methods listed only GET
# and POST, every edit failed in the browser while the API itself stayed
# healthy — invisible to a status-code check, and reproducible only by clicking.
allowed_methods="$(curl -s -i -m 90 -X OPTIONS \
  "$API_URL/api/items/00000000-0000-0000-0000-000000000000" \
  -H "Origin: $SITE_URL" \
  -H 'Access-Control-Request-Method: PATCH' \
  -H 'Access-Control-Request-Headers: content-type' \
  | tr -d '\r' \
  | awk -F': ' 'tolower($1) == "access-control-allow-methods" { print $2 }')"

name="CORS preflight allows PUT, PATCH and DELETE"
if [ -z "$allowed_methods" ]; then
  report_fail "$name" "no access-control-allow-methods header returned"
elif [[ "$allowed_methods" == *PUT* && "$allowed_methods" == *PATCH* && "$allowed_methods" == *DELETE* ]]; then
  report_pass "$name" "$allowed_methods"
else
  report_fail "$name" "got '$allowed_methods'"
fi

# The public collection routes are the only unauthenticated data routes.
# /shelf and /shelf/:id are the only pages that fetch them; every
# page also asks /api/auth/me once (RootLayout) and treats failure as signed
# out. Home and Projects read the static snapshot below, never the API.
check_equals "GET /api/public/items unauthenticated" \
  "$(http_status "$API_URL/api/public/items")" "200"

check_equals "GET /api/public/stats unauthenticated" \
  "$(http_status "$API_URL/api/public/stats")" "200"

# The Games page's figures: the same body, games only.
check_equals "GET /api/public/stats?type=game unauthenticated" \
  "$(http_status "$API_URL/api/public/stats?type=game")" "200"

# Lists (shelf cards parity, wave C): the index answers JSON, an array.
lists_status="$(http_status "$API_URL/api/public/lists")"
check_equals "GET /api/public/lists unauthenticated" "$lists_status" "200"

# Asserts an absence, which is the whole reason the public router hand-writes
# its response model instead of serializing the ORM object. A private column
# added later would be published with no code change and nothing to notice it.
# Defined before the first check that reads it: under `set -u` an unset one
# fails inside the `if` and reads as a pass.
# Keys only (a trailing colon): a value can be the same word, e.g. the comic
# tag group "based_on".
PRIVATE_KEYS='"(notes|note|owned_format|is_public|source_metadata|similar_games|external_source|external_id|cart_id|format_source|region|acquired_at|pinned_at|store_listings|physical_editions|catalogue_[a-z_]*|price|snapshot|format_route|listing_ids|batch_id|based_on|reason_source|store_lines|hypes|ranked_by|model_note|based_on_titles|buyable|where_watched|where|minutes_in|seen_before|tmdb_id|recommendation[a-z_]*)"[[:space:]]*:'

# The play journal (migration 0007): the diary is public games only and
# never the note; the journal itself is admin only. curl sends no Origin, so
# the POST reaches the auth check rather than core/middleware/origin_check.py.
check_equals "GET /api/public/diary?year=2026" \
  "$(http_status "$API_URL/api/public/diary?year=2026")" "200"
check_equals "GET /api/public/diary with a nonsense year is 422" \
  "$(http_status "$API_URL/api/public/diary?year=1066")" "422"
diary_body="$(curl -s -m 90 "$API_URL/api/public/diary?year=2026")"
if printf '%s' "$diary_body" | grep -qE "$PRIVATE_KEYS"; then
  report_fail "public diary exposes no private fields" "found a private key"
else
  report_pass "public diary exposes no private fields" "no note"
fi
# The public Watched diary: title, year, poster, rating and date only. Where I
# watched, the note and the log's ids stay private. item_id is not in
# PRIVATE_KEYS (the diary route above returns it), so it is checked here.
check_equals "GET /api/public/watched" \
  "$(http_status "$API_URL/api/public/watched")" "200"
watched_body="$(curl -s -m 90 "$API_URL/api/public/watched")"
if printf '%s' "$watched_body" | jq -e '(.entries | type) == "array"' > /dev/null 2>&1; then
  report_pass "public watched has an entries array" "array"
else
  report_fail "public watched has an entries array" "got '${watched_body:0:80}'"
fi
if printf '%s' "$watched_body" | grep -qE "$PRIVATE_KEYS|\"item_id\"[[:space:]]*:"; then
  report_fail "public watched exposes no private fields" "found a private key"
else
  report_pass "public watched exposes no private fields" "no where_watched/note"
fi
# The public Watching queue: title, year, poster, film or show and state only.
# The services, reason, score, minutes and TMDB id stay private. Its own
# pattern: the diary has `minutes` and the pick-for-me snapshot has `score`,
# so those cannot join PRIVATE_KEYS, which scans every body above.
QUEUE_PRIVATE_KEYS='"(services|reason|score|slots_used|minutes|season|episode|episodes|built_at|id|position|status|kind|item_id|title_id)"[[:space:]]*:'
check_equals "GET /api/public/queue" \
  "$(http_status "$API_URL/api/public/queue")" "200"
queue_body="$(curl -s -m 90 "$API_URL/api/public/queue")"
if printf '%s' "$queue_body" | jq -e '(.entries | type) == "array"' > /dev/null 2>&1; then
  report_pass "public queue has an entries array" "array"
else
  report_fail "public queue has an entries array" "got '${queue_body:0:80}'"
fi
if printf '%s' "$queue_body" | grep -qE "$PRIVATE_KEYS|$QUEUE_PRIVATE_KEYS"; then
  report_fail "public queue exposes no private fields" "found a private key"
else
  report_pass "public queue exposes no private fields" "no services/reason/score"
fi
check_equals "POST /api/items/{id}/sessions unauthenticated" \
  "$(curl -s -o /dev/null -w '%{http_code}' -m 90 -X POST -H 'Content-Type: application/json' -d '{}' "$API_URL/api/items/00000000-0000-4000-8000-000000000000/sessions")" "401"

# Analytics (migration 0008). The beacon answers 204 to anything, so this
# proves the route is up; its path is no public route, so the view is
# dropped and a smoke run never adds to the counts. The read is admin only.
check_equals "POST /api/track answers 204 (text/plain, dropped)" \
  "$(curl -s -o /dev/null -w '%{http_code}' -m 90 -X POST -H 'Content-Type: text/plain;charset=UTF-8' -d '{"path":"/smoke-check","ref":"","device":"desktop"}' "$API_URL/api/track")" "204"
check_equals "GET /api/analytics unauthenticated" \
  "$(http_status "$API_URL/api/analytics")" "401"

# The forecast job (nightly.yml): admin or job token only.
check_equals "POST /api/weather/refresh unauthenticated" \
  "$(curl -s -o /dev/null -w '%{http_code}' -m 90 -X POST "$API_URL/api/weather/refresh")" "401"

check_equals "GET /shelf (deep link)" "$(http_status "$SITE_URL/shelf")" "200"
check_equals "GET /spine (legacy redirect path)" "$(http_status "$SITE_URL/spine")" "200"
check_equals "GET /collection (legacy redirect path)" "$(http_status "$SITE_URL/collection")" "200"

public_body="$(curl -s -m 90 "$API_URL/api/public/items")"
if printf '%s' "$public_body" | grep -qE "$PRIVATE_KEYS"; then
  report_fail "public items expose no private fields" "found a private key in the response"
else
  report_pass "public items expose no private fields" "no notes/owned_format/is_public/ids/copy details"
fi

lists_body="$(curl -s -m 90 "$API_URL/api/public/lists")"
if printf '%s' "$lists_body" | jq -e 'type == "array"' > /dev/null 2>&1; then
  report_pass "public lists is a JSON array" "array"
else
  report_fail "public lists is a JSON array" "got '${lists_body:0:80}'"
fi
if printf '%s' "$lists_body" | grep -qE "$PRIVATE_KEYS"; then
  report_fail "public lists expose no private fields" "found a private key in the response"
else
  report_pass "public lists expose no private fields" "no private key"
fi

stats_body="$(curl -s -m 90 "$API_URL/api/public/stats")"
if printf '%s' "$stats_body" | grep -q '"by_type"' &&
  printf '%s' "$stats_body" | grep -q '"finishes_by_month"'; then
  report_pass "public stats has the expected shape" "by_type and finishes_by_month present"
else
  report_fail "public stats has the expected shape" "got '$stats_body'"
fi

# The shelf's hero numbers read these. Their absence would render as blanks
# rather than an error, which is why they are asserted by name.
if printf '%s' "$stats_body" | grep -q '"owned"' &&
  printf '%s' "$stats_body" | grep -q '"average_rating"'; then
  report_pass "public stats has the shelf fields" "owned and average_rating present"
else
  report_fail "public stats has the shelf fields" "got '$stats_body'"
fi

# E7b: the copy on the shelf. An empty collection still serializes every
# field, so these hold whether or not anything has been published.
if [ "$public_body" = "[]" ] ||
  { printf '%s' "$public_body" | grep -q '"platform"' &&
    printf '%s' "$public_body" | grep -q '"physical_format"'; }; then
  report_pass "public items carry platform and format" "platform, physical_format"
else
  report_fail "public items carry platform and format" "fields missing from public items"
fi

if printf '%s' "$stats_body" | grep -q '"by_format"'; then
  report_pass "public stats has the format counts" "by_format present"
else
  report_fail "public stats has the format counts" "got '$stats_body'"
fi

# The build-time snapshot (frontend/scripts/fetch-snapshot.mjs). A build
# whose fetch failed ships without one, and the site then behaves as it did
# before the snapshot existed, so absence is a warning. A snapshot that is
# present must be JSON and must hold nothing the API itself would not publish.
snapshot_check() {
  local name="$1" url="$SITE_URL/snapshot/$1.json" type body
  type="$(curl -s -o /dev/null -m 90 -w '%{content_type}' "$url")"
  case "$type" in
    application/json*) ;;
    *)
      report_warn "snapshot $name.json" "not deployed (got '${type:-no response}')"
      return
      ;;
  esac
  body="$(curl -s -m 90 "$url")"
  if printf '%s' "$body" | grep -qE "$PRIVATE_KEYS"; then
    report_fail "snapshot $name.json" "found a private key"
  else
    report_pass "snapshot $name.json" "JSON, public fields only"
  fi
}

for name in items stats next site-stats; do
  snapshot_check "$name"
done

# The read-only outputs must carry none of the fields that describe the
# owner's shopping or use of the tool. jq checks the shape of /next below.
# Tonight publishes slot_label (Tonight picks, D1); the raw slot stays out.
OUTPUT_FORBIDDEN='"(score|slot|store|price|currency|availability|preorder_closes_at|url|batch_id|based_on|lane|section|hypes|listing_ids|format_source|format_note|status|acquired_at|notes|cart_id|reason|reason_source)"'
if ! command -v jq > /dev/null; then
  report_fail "jq is installed" "the public next check needs it"
fi

# /api/public/picks and /api/public/radar are retired; /next replaced both.
# FastAPI's JSON 404 pins that they are gone, not merely unused: a 404 from
# anything else (a proxy, an undeployed API) carries no JSON detail.
for retired in picks radar; do
  retired_resp="$(curl -s -m 90 -w '\n%{http_code}' "$API_URL/api/public/$retired")"
  retired_status="$(printf '%s' "$retired_resp" | tail -n 1)"
  retired_body="$(printf '%s' "$retired_resp" | sed '$d')"
  if [ "$retired_status" = "404" ] &&
    printf '%s' "$retired_body" | jq -e 'has("detail")' > /dev/null 2>&1; then
    report_pass "GET /api/public/$retired is a JSON 404" "$retired_body"
  else
    report_fail "GET /api/public/$retired is a JSON 404" \
      "got $retired_status '$retired_body'"
  fi
done

# Spine Next: What's next is a page and a public object with its sections.
check_equals "GET /shelf/next (deep link)" "$(http_status "$SITE_URL/shelf/next")" "200"
next_body="$(curl -s -m 90 "$API_URL/api/public/next")"
if printf '%s' "$next_body" | jq -e \
  'type == "object" and (["tonight","wanted","buy_now","preorders","later","not_on_cartridge","generated_at"] - keys == [])' \
  > /dev/null 2>&1; then
  report_pass "public next has its sections" "object, all keys"
else
  report_fail "public next has its sections" "got '${next_body:0:80}'"
fi
# Recommendation engine: the picks are live, so generated_at no longer
# dates them, and Tonight carries the Read next and Watch next lanes.
if printf '%s' "$next_body" | jq -e \
  '(.generated_at | has("picks") | not) and (.tonight.read_next | type == "array") and (.tonight.watch_next | type == "array")' \
  > /dev/null 2>&1; then
  report_pass "public next has live picks and both lanes" "no picks date, two arrays"
else
  report_fail "public next has live picks and both lanes" "got '${next_body:0:80}'"
fi
# What's next also carries no id, rank or Discover note (spec, S1): its
# games are keyed by item_id. Exact-quoted and followed by a colon (a JSON
# key, like PRIVATE_KEYS), so "id" never matches "item_id" nor an HTML
# attribute such as <div id="root"> in a SPA fallback page.
NEXT_FORBIDDEN="${OUTPUT_FORBIDDEN%)\"}|id|rank|model_note|ranked_by)\"[[:space:]]*:"
if printf '%s' "$next_body" | grep -qE "$NEXT_FORBIDDEN"; then
  report_fail "public next exposes no private fields" "found a forbidden key"
else
  report_pass "public next exposes no private fields" "no forbidden key"
fi

# Pick for me: every one of the 88 combinations is answered, each naming
# only games the body carries a card for. The score and its terms are the
# card's working and are published; every other forbidden key stays out.
pick_body="$(curl -s -m 90 "$API_URL/api/public/pick-for-me")"
if printf '%s' "$pick_body" | jq -e \
  '(.combos | keys | length) == 88 and ([.combos[][] .item_id] - (.games | keys) == [])' \
  > /dev/null 2>&1; then
  report_pass "public pick-for-me answers all 88 combinations" "every pick has its card"
else
  report_fail "public pick-for-me answers all 88 combinations" "got '${pick_body:0:80}'"
fi
PICK_FORBIDDEN="$(printf '%s' "$NEXT_FORBIDDEN" | sed 's/"(score|/"(/')"
if printf '%s' "$pick_body" | grep -qE "$PICK_FORBIDDEN"; then
  report_fail "public pick-for-me exposes no private fields" "found a forbidden key"
else
  report_pass "public pick-for-me exposes no private fields" "no forbidden key"
fi

# Comics: the shelf page has its own head, and the public body is the series.
check_equals "GET /shelf/comics (deep link)" "$(http_status "$SITE_URL/shelf/comics")" "200"
check_equals "GET /shelf/comics has its own prerendered title" \
  "$(curl -s -m 90 "$SITE_URL/shelf/comics" | grep -o '<title>[^<]*</title>')" "<title>Comics · My Shelf</title>"
comics_body="$(curl -s -m 90 "$API_URL/api/public/comics")"
if printf '%s' "$comics_body" | jq -e '(.series | type) == "array"' > /dev/null 2>&1; then
  report_pass "GET /api/public/comics has its series" "series is an array"
else
  report_fail "GET /api/public/comics has its series" "got '${comics_body:0:80}'"
fi
# Dated reads (#1302). The snapshot can be older than the API, so only the API
# body must list and count them. This block reads bodies through here-strings:
# under pipefail a `printf | grep -q` whose match comes early in a large body
# exits 141, and the check would fall through to a pass.
if jq -e '(.reads | type) == "array"' <<<"$comics_body" > /dev/null 2>&1; then
  report_pass "GET /api/public/comics has its reads" "reads is an array"
else
  report_fail "GET /api/public/comics has its reads" \
    ".reads is $(jq -r '.reads | type' <<<"$comics_body" 2>/dev/null || echo unreadable)"
fi
if jq -e '.undated_issues_read | type == "number" and . >= 0 and . == floor' \
  <<<"$comics_body" > /dev/null 2>&1; then
  report_pass "GET /api/public/comics counts its undated reads" "a whole number"
else
  report_fail "GET /api/public/comics counts its undated reads" \
    "undated_issues_read is not a non-negative integer"
fi
# Comics privacy, body and snapshot. These keys are the comics tracker's own
# and stay out of PRIVATE_KEYS, which scans every other body. Keys only, as
# there.
COMICS_FORBIDDEN='"(issues_skipped|following|edited|intake_entry_id|kind_raw|tag_attempts|tags_edited)"[[:space:]]*:'
comics_privacy_check() {
  local label="public comics ($1) exposes no private fields" body="$2"
  if grep -qE "$PRIVATE_KEYS|$COMICS_FORBIDDEN" <<<"$body"; then
    report_fail "$label" "found a forbidden key"
  elif ! jq -e '(.series | type) == "array"' <<<"$body" > /dev/null 2>&1; then
    report_fail "$label" "not the comics body, nothing to vouch for"
  else
    report_pass "$label" "no forbidden key"
  fi
}
comics_privacy_check API "$comics_body"
comics_snapshot_type="$(curl -s -o /dev/null -m 90 -w '%{content_type}' "$SITE_URL/snapshot/comics.json")"
case "$comics_snapshot_type" in
  application/json*)
    comics_privacy_check snapshot "$(curl -s -m 90 "$SITE_URL/snapshot/comics.json")"
    ;;
  *)
    report_warn "public comics (snapshot) exposes no private fields" \
      "snapshot not deployed (got '${comics_snapshot_type:-no response}')"
    ;;
esac

# Spine tour: the field guide is a page with its own head, and the status
# behind the landing's strip is five counts, nothing more.
check_equals "GET /shelf/how (deep link)" "$(http_status "$SITE_URL/shelf/how")" "200"
how_html="$(curl -s -m 90 "$SITE_URL/shelf/how")"
check_equals "GET /shelf/how has its own prerendered title" \
  "$(printf '%s' "$how_html" | grep -o '<title>[^<]*</title>')" "<title>Tour · My Shelf</title>"
# The tour draws stores as "store withheld"; none of the watched stores'
# hosts (STORES in backend/physical_sources/stores.py) may reach its page.
STORE_HOSTS='limitedrungames|iam8bit|strictlylimitedgames|premiumeditiongames|nicalis|aksysgames|aksyseurope|fangamer|superraregames|pixelheart|gamefairy|1printgames'
if printf '%s' "$how_html" | grep -qiE "$STORE_HOSTS"; then
  report_fail "GET /shelf/how names no store" "found a store host"
else
  report_pass "GET /shelf/how names no store" "no store host"
fi
check_equals "GET /api/public/status" "$(http_status "$API_URL/api/public/status")" "200"
status_body="$(curl -s -m 90 "$API_URL/api/public/status")"
if printf '%s' "$status_body" | jq -e \
  'type == "object" and (keys == ["listings","platforms","refreshed_at","stores_watched","titles"])' \
  > /dev/null 2>&1; then
  report_pass "public status has exactly its five keys" "object, five keys"
else
  report_fail "public status has exactly its five keys" "got '${status_body:0:80}'"
fi
# One pass or fail per source. A snapshot that is not JSON (the SPA fallback
# page, when the build shipped none) is a warning and skipped, as in
# snapshot_check, not scanned: HTML is not a body the API publishes.
status_privacy_check() {
  local label="$1" body="$2"
  if printf '%s' "$body" | grep -qE "$PRIVATE_KEYS|$NEXT_FORBIDDEN"; then
    report_fail "public status ($label) exposes no private fields" "found a forbidden key"
  else
    report_pass "public status ($label) exposes no private fields" "no forbidden key"
  fi
}
status_privacy_check API "$status_body"
status_snapshot_type="$(curl -s -o /dev/null -m 90 -w '%{content_type}' "$SITE_URL/snapshot/status.json")"
case "$status_snapshot_type" in
  application/json*)
    status_privacy_check snapshot "$(curl -s -m 90 "$SITE_URL/snapshot/status.json")"
    ;;
  *)
    report_warn "public status (snapshot) exposes no private fields" \
      "snapshot not deployed (got '${status_snapshot_type:-no response}')"
    ;;
esac

# The public site stats (/stats): both ranges, the public reductions, and
# never the best day's referrer, which could name a host the fold hid.
check_equals "GET /api/public/site-stats" "$(http_status "$API_URL/api/public/site-stats")" "200"
site_stats_body="$(curl -s -m 90 "$API_URL/api/public/site-stats")"
if printf '%s' "$site_stats_body" | jq -e \
  'keys == ["all","thirty"]
   and (.thirty.views | type == "number")
   and (.thirty.referrers_other | type == "number")
   and ((.thirty.referrers | length) <= 10)
   and ([.thirty, .all] | all(.best_day == null or (.best_day | keys == ["day","views"])))' \
  > /dev/null 2>&1; then
  report_pass "public site-stats has both ranges, reduced" "thirty and all, no best-day referrer"
else
  report_fail "public site-stats has both ranges, reduced" "got '${site_stats_body:0:80}'"
fi

# The nightly job's token: no token and a wrong one are both refused.
check_equals "POST /api/comics/refresh with a wrong job token" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST \
    -H 'Authorization: Bearer wrong' -H 'Content-Type: application/json' \
    -d '{}' "$API_URL/api/comics/refresh")" \
  "401"

# 401 rather than 404 or 405 proves both routes exist, are declared ahead of
# /{item_id}, and are gated.
check_equals "PATCH /api/items/bulk unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X PATCH \
    -H 'Content-Type: application/json' -d '{}' "$API_URL/api/items/bulk")" \
  "401"

# E8a: Play Next is admin-only; Up next is public as a flag.
check_equals "POST /api/picker/next unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' -d '{}' "$API_URL/api/picker/next")" \
  "401"

if [ "$public_body" = "[]" ] || printf '%s' "$public_body" | grep -q '"pinned"'; then
  report_pass "public items carry the Up next flag" "pinned"
else
  report_fail "public items carry the Up next flag" "pinned missing from public items"
fi

check_equals "POST /api/items/refresh-metadata/bulk unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST \
    "$API_URL/api/items/refresh-metadata/bulk?type=game")" \
  "401"

# A 404 with a JSON body proves the item route exists and misses cleanly. A
# 422 would mean the id was not parsed as a uuid; a 500 that the lookup broke;
# an HTML 404 that the route is not deployed at all.
item_miss="$(curl -s -m 90 -w '\n%{http_code}' \
  "$API_URL/api/public/items/00000000-0000-0000-0000-000000000000")"
item_miss_status="$(printf '%s' "$item_miss" | tail -n 1)"
item_miss_body="$(printf '%s' "$item_miss" | sed '$d')"
if [ "$item_miss_status" = "404" ] && printf '%s' "$item_miss_body" | grep -q '"detail"'; then
  report_pass "GET /api/public/items/<unknown> is a JSON 404" "$item_miss_body"
else
  report_fail "GET /api/public/items/<unknown> is a JSON 404" \
    "got $item_miss_status '$item_miss_body'"
fi

# The item page is a nested public route; like the admin detail view below,
# only the static host can prove its rewrite serves it on a deep link.
check_equals "GET /shelf/<id> (nested deep link)" \
  "$(http_status "$SITE_URL/shelf/00000000-0000-0000-0000-000000000000")" \
  "200"

# 401 rather than 404 proves the route exists and is gated. A 404 here would
# mean the bulk publish endpoint is silently absent, which looks identical
# from the browser to a permissions problem.
check_equals "POST /api/items/visibility unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' -d '{"is_public":true}' \
    "$API_URL/api/items/visibility")" \
  "401"

# The item detail view is a nested route. Local dev will not catch a rewrite
# that fails on it: Vite serves unknown paths differently from a CDN.
check_equals "GET /admin/collection/<id> (nested deep link)" \
  "$(http_status "$SITE_URL/admin/collection/00000000-0000-0000-0000-000000000000")" \
  "200"

# The physical catalogue (E7c) is admin-only end to end: 401 rather than 404
# proves each route exists and is gated before it does anything.
check_equals "POST /api/physical/refresh unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/physical/refresh")" \
  "401"
check_equals "POST /api/physical/resolve unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/physical/resolve")" \
  "401"
check_equals "GET /api/physical/status unauthenticated" \
  "$(http_status "$API_URL/api/physical/status")" \
  "401"
check_equals "POST /api/physical/refresh-switch1 unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/physical/refresh-switch1")" \
  "401"
check_equals "GET /admin/catalogue (deep link)" "$(http_status "$SITE_URL/admin/catalogue")" "200"
check_equals "POST /api/recommendations/generate unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/recommendations/generate")" \
  "401"
check_equals "GET /api/recommendations unauthenticated" \
  "$(http_status "$API_URL/api/recommendations?kind=radar")" \
  "401"
check_equals "GET /api/recommendations/watching unauthenticated" \
  "$(http_status "$API_URL/api/recommendations/watching")" \
  "401"
check_equals "GET /api/recommendations/store-list unauthenticated" \
  "$(http_status "$API_URL/api/recommendations/store-list")" \
  "401"
check_equals "GET /api/recommendations?kind=discover unauthenticated" \
  "$(http_status "$API_URL/api/recommendations?kind=discover")" \
  "401"
check_equals "POST /api/recommendations/{id}/want unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/recommendations/00000000-0000-0000-0000-000000000000/want")" \
  "401"
check_equals "POST /api/recommendations/{id}/own unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/recommendations/00000000-0000-0000-0000-000000000000/own")" \
  "401"
check_equals "GET /admin/radar (deep link)" "$(http_status "$SITE_URL/admin/radar")" "200"
check_equals "GET /admin/discover (deep link)" "$(http_status "$SITE_URL/admin/discover")" "200"
check_equals "GET /admin/store-list (deep link)" "$(http_status "$SITE_URL/admin/store-list")" "200"
check_equals "GET /admin/pull-list (deep link)" "$(http_status "$SITE_URL/admin/pull-list")" "200"
check_equals "GET /api/comics/pull-list unauthenticated" \
  "$(http_status "$API_URL/api/comics/pull-list")" "401"
check_equals "POST /api/comics/refresh unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/comics/refresh")" \
  "401"

# The Closet is admin-only end to end: 401 rather than 404 proves each route
# exists and is gated, the photo included (it is never public).
check_equals "GET /api/closet/garments/{id}/image unauthenticated" \
  "$(http_status "$API_URL/api/closet/garments/1/image")" "401"
check_equals "POST /api/closet/jobs/tag unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/closet/jobs/tag")" \
  "401"
check_equals "POST /api/closet/fit-check unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST \
    -H 'Content-Type: application/json' -d '{"url":"https://example.com/x"}' \
    "$API_URL/api/closet/fit-check")" \
  "401"
check_equals "GET /api/closet/today unauthenticated" \
  "$(http_status "$API_URL/api/closet/today")" "401"
check_equals "GET /api/closet/week unauthenticated" \
  "$(http_status "$API_URL/api/closet/week")" "401"
check_equals "GET /api/closet/whatif unauthenticated" \
  "$(http_status "$API_URL/api/closet/whatif")" "401"
check_equals "POST /api/closet/plans/{day}/swap unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/closet/plans/2026-01-01/swap")" \
  "401"
check_equals "POST /api/closet/jobs/week unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/closet/jobs/week")" \
  "401"
check_equals "POST /api/closet/jobs/plan unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/closet/jobs/plan")" \
  "401"
check_equals "GET /api/closet/history unauthenticated" \
  "$(http_status "$API_URL/api/closet/history")" "401"
check_equals "GET /api/closet/review unauthenticated" \
  "$(http_status "$API_URL/api/closet/review")" "401"
check_equals "GET /api/closet/insights unauthenticated" \
  "$(http_status "$API_URL/api/closet/insights")" "401"
check_equals "GET /api/closet/trips unauthenticated" \
  "$(http_status "$API_URL/api/closet/trips")" "401"
check_equals "GET /api/closet/trips/{id} unauthenticated" \
  "$(http_status "$API_URL/api/closet/trips/00000000-0000-0000-0000-000000000000")" "401"
check_equals "POST /api/closet/jobs/opinion unauthenticated" \
  "$(curl -s -o /dev/null -m 90 -w '%{http_code}' -X POST "$API_URL/api/closet/jobs/opinion")" \
  "401"
check_equals "GET /admin/closet/review (deep link)" \
  "$(http_status "$SITE_URL/admin/closet/review")" "200"
check_equals "GET /admin/closet/today (deep link)" \
  "$(http_status "$SITE_URL/admin/closet/today")" "200"
check_equals "GET /admin/closet/week (deep link)" \
  "$(http_status "$SITE_URL/admin/closet/week")" "200"
check_equals "GET /admin/closet/history (deep link)" \
  "$(http_status "$SITE_URL/admin/closet/history")" "200"
check_equals "GET /admin/closet (deep link)" "$(http_status "$SITE_URL/admin/closet")" "200"
check_equals "GET /admin/closet/profile (deep link)" \
  "$(http_status "$SITE_URL/admin/closet/profile")" "200"
# Admin pages are noindex in both URL forms. The slash form is a prerendered
# head with the robots meta; the no-slash and dynamic forms are rewritten to
# /admin/index.html (the same head), and the X-Robots-Tag header covers both
# (#1163). One GET, so the status, header and body come from the same response.
# Returns 0 and prints header|meta when noindex, 1 when indexable, 2 when the
# request failed or was not a 200.
is_noindex() {
  local response status headers
  response="$(curl -s -i -m 90 "$1")" || return 2
  response="${response//$'\r'/}"
  status="$(printf '%s\n' "$response" | head -n 1)"
  case "$status" in
    HTTP/*" 200"*) ;;
    *) return 2 ;;
  esac
  headers="${response%%$'\n\n'*}"
  if printf '%s\n' "$headers" | grep -qi '^x-robots-tag:.*noindex'; then
    echo header; return 0
  fi
  if printf '%s\n' "$response" | grep -q 'name="robots" content="noindex"'; then
    echo meta; return 0
  fi
  return 1
}
for closet_path in /admin /admin/closet /admin/closet/profile /admin/closet/history /admin/closet/today /admin/closet/week /admin/closet/review /admin/closet/trips /admin/closet/trips/new /admin/collection/00000000-0000-0000-0000-000000000000; do
  for form in "$closet_path" "$closet_path/"; do
    noindex_rc=0
    noindex_via="$(is_noindex "$SITE_URL$form")" || noindex_rc=$?
    if [ "$noindex_rc" -eq 0 ]; then
      report_pass "GET $form is noindex" "$noindex_via"
    elif [ "$noindex_rc" -eq 2 ]; then
      report_fail "GET $form is noindex" "request failed or was not HTTP 200"
    else
      report_fail "GET $form is noindex" "no X-Robots-Tag noindex header or robots meta"
    fi
  done
done
for public_path in /shelf/watched /shelf/queue /; do
  noindex_rc=0
  is_noindex "$SITE_URL$public_path" >/dev/null || noindex_rc=$?
  if [ "$noindex_rc" -eq 1 ]; then
    report_pass "GET $public_path is indexable" "no noindex header or meta"
  elif [ "$noindex_rc" -eq 0 ]; then
    report_fail "GET $public_path is indexable" "public page is noindex"
  else
    report_fail "GET $public_path is indexable" "request failed or was not HTTP 200"
  fi
done

login_location="$(curl -s -o /dev/null -m 90 -w '%{redirect_url}' "$API_URL/api/auth/login")"
case "$login_location" in
  *accounts.google.com*) report_pass "auth/login redirects to Google" "accounts.google.com" ;;
  *) report_fail "auth/login redirects to Google" "got '${login_location:-<none>}'" ;;
esac

# Directly tests the vulnerability this sub-project fixes.
#
# The origin below is deliberately an onrender.com subdomain, not a generic
# "evil.example". The old rule was allow_origin_regex=https://.*\.onrender\.com
# with credentials enabled, so any Render-hosted app could make credentialed
# requests to this API. A generic bad origin was never matched by that regex and
# would pass this check even while the hole was wide open.
forged_origin="https://not-my-site.onrender.com"
forged_acao="$(curl -s -o /dev/null -m 90 -D - -H "Origin: $forged_origin" "$API_URL/api/health" | grep -i '^access-control-allow-origin:' | tr -d '\r')"
if printf '%s' "$forged_acao" | grep -q 'onrender.com'; then
  report_fail "CORS rejects other onrender.com origins" "API echoed $forged_acao"
else
  report_pass "CORS rejects other onrender.com origins" "no ACAO for $forged_origin"
fi

# Proves the public pages ship their own content, rather than fetching the retired /api/projects.
asset="$(curl -s -m 90 "$SITE_URL/" | grep -o '/assets/[^"]*\.js' | head -1)"
if [ -z "$asset" ]; then
  report_fail "bundle has no /api/projects reference" "no JS asset found in index.html"
elif curl -s -m 90 "$SITE_URL$asset" | grep -q '/api/projects'; then
  report_fail "bundle has no /api/projects reference" "bundle still references /api/projects"
else
  report_pass "bundle has no /api/projects reference" "$asset"
fi

# Drafts must be excluded from the production build, not merely hidden at
# render time. This asserts an absence, which is exactly what eyeballing the
# deployed site cannot catch.
if [ -z "$asset" ]; then
  # Without an asset there is nothing to inspect, so passing here would report
  # success having checked nothing at all.
  report_fail "no draft content in bundle" "no JS asset found in index.html"
elif curl -s -m 90 "$SITE_URL$asset" | grep -q 'DRAFTONLYMARKER'; then
  report_fail "no draft content in bundle" "draft marker found in $asset"
else
  report_pass "no draft content in bundle" "$asset"
fi

echo
echo "$pass passed, $fail failed, $warn warned"
[ "$fail" -eq 0 ]
