#!/usr/bin/env bash
# Tests for .github/workflows/nightly.yml (#1279). No network, no real pip or
# python: the two cutout steps' run blocks are cut out of the YAML with awk and
# run against stubs. NIGHTLY_YML overrides the workflow under test.
# The secrets guard reads the YAML only: it does not follow GITHUB_ENV writes,
# so a secret an earlier step exports there is not seen.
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
# removed; any other use of the word `secrets`, in any case, is a reference.
# Comment lines are ignored. Prints one "bad ..." line per offender and one
# "install <step>" line per step that installs packages.
scan="$(awk -v q="'" '
  function secret(line) {
    line = tolower(line)
    gsub("secrets\\.[a-z0-9_]+ *!= *" q q, "", line)
    return line ~ /(^|[^a-z0-9_])secrets([^a-z0-9_]|$)/
  }
  function flush() {
    if (installs) { print "install " title; if (leak) print "bad install step is given a secret: " title }
    instep = installs = leak = inrun = 0
  }
  BEGIN {
    envat = -1
    # Options, each with an optional value, may sit between tool and verb.
    opts = "([ \t]+-[^ \t]+([ \t]+[^- \t][^ \t]*)?)*[ \t]+"
    end = "([^a-z0-9_-]|$)"
    install = "(pip3?" opts "install|npm" opts "(ci|install|i)|playwright" opts "install(-deps)?)" end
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
    if (inrun && tolower($0) ~ install) installs = 1
  }
  END { flush() }
' "$yml")"
check "no secret reaches an install step or a shared env" "" "$(printf '%s\n' "$scan" | grep '^bad ')"
for name in "Install the store walk's one dependency" "Install the cutout dependencies"; do
  check "the scan sees an install in: $name" 1 "$(printf '%s\n' "$scan" | grep -c -x -F "install name: $name")"
done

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
check "install step env" "HAS_JOB_TOKEN: \${{ secrets.JOB_TOKEN != '' }}" "$(env_lines "$install_name")"
check "run step env" 'JOB_TOKEN: ${{ secrets.JOB_TOKEN }}
CUTOUT_CAP: ${{ inputs.cutout_cap }}
INSTALL_STATUS: ${{ steps.cutouts_install.outputs.status }}' "$(env_lines "$run_name")"
check "install step id" 1 "$(step "$install_name" | grep -c -x '        id: cutouts_install')"
check "run step id" 1 "$(step "$run_name" | grep -c -x '        id: cutouts')"
for name in "$install_name" "$run_name"; do
  check "continue-on-error: $name" 1 "$(step "$name" | grep -c -x '        continue-on-error: true')"
done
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
