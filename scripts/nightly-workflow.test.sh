#!/usr/bin/env bash
# Tests for .github/workflows/nightly.yml (#1279). No network, no real pip or
# python: the two cutout steps' run blocks are cut out of the YAML with awk and
# run against stubs. NIGHTLY_YML overrides the workflow under test.
#
#   ./scripts/nightly-workflow.test.sh
set -u

here="$(cd "$(dirname "$0")" && pwd)"
yml="${NIGHTLY_YML:-$here/../.github/workflows/nightly.yml}"
tmp="$(mktemp -d)" || exit 1
trap 'find "$tmp" -type f -exec rm -f {} +; find "$tmp" -depth -type d -exec rmdir {} +' EXIT
fails=0

check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi
}

[ -r "$yml" ] || { echo "FAIL cannot read $yml"; exit 1; }

# --- No install step, and no env above the steps, is given a secret. ---
# Steps are the "      - " items. `secrets.NAME != ''` is a boolean, so it is
# removed before looking for other references. Comment lines are ignored.
# Prints one "bad ..." line per offender and, last, the install steps counted.
scan="$(awk -v q="'" '
  function secret(line) {
    gsub("secrets\\.[A-Za-z0-9_]+ *!= *" q q, "", line)
    return line ~ /(^|[^A-Za-z0-9_])secrets *([).[]|:)/
  }
  function flush() {
    if (installs) { n++; if (leak) print "bad install step is given a secret: " title }
    instep = installs = leak = inrun = 0
  }
  /^[ \t]*#/ || /^[ \t]*$/ { next }
  { match($0, /^ */); indent = RLENGTH }
  envat >= 0 && indent <= envat { envat = -1 }
  instep && indent <= 6 { flush() }
  /^env:/ || /^    env:/ { envat = indent }
  envat >= 0 && secret($0) { print "bad workflow or job env references a secret: " $0 }
  /^      - / { instep = 1; title = substr($0, 9) }
  instep {
    if (secret($0)) leak = 1
    if (inrun && indent <= 8) inrun = 0
    if ($0 ~ /^(      - |        )run:/) inrun = 1
    if (inrun && $0 ~ /(pip3? +install|npm +(ci|install)|playwright +install)/) installs = 1
  }
  BEGIN { envat = -1 }
  END { flush(); print n + 0 }
' "$yml")"
count="$(printf '%s\n' "$scan" | tail -n 1)"
check "no secret reaches an install step or a shared env" "" "$(printf '%s\n' "$scan" | grep '^bad ')"
check "the scan found install steps" true "$([ "$count" -gt 0 ] && echo true || echo false)"

# --- The two cutout steps, run as the workflow runs them. ---
step() { # step name: the step's lines
  awk -v want="      - name: $1" '
    /^      - / || /^ ? ? ? ? ? ?[^ ]/ { on = ($0 == want) }
    on' "$yml"
}
run_block() { # step name: its `run: |` script, unindented
  step "$1" | awk '
    on && !/^$/ && !/^          / { on = 0 }
    on { print substr($0, 11) }
    /^        run: \|$/ { on = 1 }'
}
env_lines() { # step name: its env entries, unindented
  step "$1" | awk '
    /^          #/ { next }
    on && !/^          / { on = 0 }
    on { print substr($0, 11) }
    /^        env:$/ { on = 1 }'
}

install_name="Install the cutout dependencies"
run_name="Cut out new closet photos"
run_block "$install_name" > "$tmp/install.sh"
run_block "$run_name" > "$tmp/run.sh"
for f in install run; do
  [ -s "$tmp/$f.sh" ] || { echo "FAIL no run block extracted for the $f step from $yml"; exit 1; }
done

# The cases below set each step's env by hand, so pin what the YAML declares.
install_env="$(env_lines "$install_name")"
check "install step env keys" HAS_JOB_TOKEN "$(printf '%s\n' "$install_env" | sed 's/:.*//')"
check "run step env keys" "JOB_TOKEN CUTOUT_CAP INSTALL_STATUS" \
  "$(env_lines "$run_name" | sed 's/:.*//' | tr '\n' ' ' | sed 's/ $//')"
check "install step id" 1 "$(step "$install_name" | grep -c '^        id: cutouts_install$')"
check "INSTALL_STATUS comes from the install step" 1 \
  "$(env_lines "$run_name" | grep -c -F 'INSTALL_STATUS: ${{ steps.cutouts_install.outputs.status }}')"
check "no expression inside the run blocks" 0 "$(cat "$tmp/install.sh" "$tmp/run.sh" | grep -c -F '${{')"

mkdir "$tmp/bin" "$tmp/work" "$tmp/work/backend" "$tmp/log"
printf 'httpx2>=1\npillow>=11.0  # floor\n' > "$tmp/work/backend/requirements.txt"
# Each stub records its arguments and whether JOB_TOKEN was in its environment.
for stub in pip python; do
  cat > "$tmp/bin/$stub" <<'STUB'
#!/usr/bin/env bash
name="${0##*/}"
echo "$*" > "$LOG/$name.args"
if [ -n "${JOB_TOKEN+x}" ]; then echo present; else echo absent; fi > "$LOG/$name.token"
if [ "$name" = pip ]; then exit "$PIP_CODE"; else exit "$PY_CODE"; fi
STUB
  chmod +x "$tmp/bin/$stub"
done

in_step() { # script, then VAR=value...: run it with only that environment
  local script="$1"
  shift
  : > "$tmp/output"
  (cd "$tmp/work" && env -i PATH="$tmp/bin:/usr/bin:/bin" GITHUB_OUTPUT="$tmp/output" \
    LOG="$tmp/log" PIP_CODE="$pip_code" PY_CODE="$py_code" "$@" bash -e "$script" > /dev/null 2>&1)
}
status_of() { sed -n 's/^status=//p' "$tmp/output"; }
seen() { cat "$tmp/log/$1.token" 2> /dev/null || echo "not run"; }

# case NAME TOKEN PIP_CODE PY_CODE: both steps, the first's status threaded on.
run_case() {
  local token="$2" has=false
  pip_code="$3" py_code="$4"
  [ -z "$token" ] || has=true
  find "$tmp/log" -type f -exec rm -f {} +
  in_step "$tmp/install.sh" HAS_JOB_TOKEN="$has"
  check "$1: install step exits 0" 0 "$?"
  install_status="$(status_of)"
  in_step "$tmp/run.sh" JOB_TOKEN="$token" CUTOUT_CAP=25 INSTALL_STATUS="$install_status"
  check "$1: run step exits 0" 0 "$?"
}

run_case "no token" "" 0 0
check "no token: pip not run" "not run" "$(seen pip)"
check "no token: python not run" "not run" "$(seen python)"
check "no token: install writes no status" "" "$install_status"
check "no token: status" no-token "$(status_of)"

run_case "install fails" dummy 7 0
check "install fails: python not run" "not run" "$(seen python)"
check "install fails: status is pip's code" 7 "$(status_of)"

run_case "script exits 1" dummy 0 1
check "script exits 1: status" 1 "$(status_of)"

run_case "script exits 3" dummy 0 3
check "script exits 3: status" 3 "$(status_of)"

run_case "success" dummy 0 0
check "success: status" 0 "$(status_of)"
check "success: pip does not see JOB_TOKEN" absent "$(seen pip)"
check "success: python sees JOB_TOKEN" present "$(seen python)"
check "success: pip arguments" "install rembg[cpu]==2.0.61 pillow>=11.0" "$(cat "$tmp/log/pip.args" 2> /dev/null)"

find "$tmp/log" -type f -exec rm -f {} +
pip_code=0 py_code=0
in_step "$tmp/run.sh" JOB_TOKEN=dummy CUTOUT_CAP=25 INSTALL_STATUS=""
check "install unfinished: run step fails" true "$([ "$?" -ne 0 ] && echo true || echo false)"
check "install unfinished: no status" "" "$(status_of)"
check "install unfinished: python not run" "not run" "$(seen python)"

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
