#!/usr/bin/env bash
# Install Playwright's Chromium and the system libraries it needs, and retry
# when the runner's apt mirror is throttled.
#
#   ./scripts/install-chromium.sh        (from frontend/, where npx finds playwright)
#
# `npx playwright install --with-deps chromium` normally takes about 20 s. On
# some runs the apt step crawls (21.9 MB at 151 kB/s took 2 min 25 s), and that
# one slow shard decides the whole run's wait. The slow part is the download,
# before anything is installed, so killing it and starting again is safe: a
# fresh attempt usually gets a faster mirror connection. The last attempt has
# no cap, so a real failure still fails the job with its own output.
#
# `timeout` only kills Playwright's own process: the apt-get it started as root
# keeps running and holds the dpkg lock, so a plain retry fails at once with
# "Could not get lock" (seen on the first CI run of this script, exit 100). So
# before each retry the stale apt-get is killed and waited for.
#
# Retrying cannot fix a bad apt source. The runner image can list
# packages.microsoft.com, which sometimes answers 403 ("no longer signed"); that
# fails `apt-get update`, which `--with-deps` runs, and so fails every attempt.
# Chromium needs nothing from that mirror, so before the first attempt any apt
# source file that mentions it is renamed with a `.disabled-by-install-chromium`
# suffix (apt ignores unknown extensions). Nothing to do when the directory or a
# matching file is absent (laptops, other runners); a failed rename only warns.
#
# Env: INSTALL_TIMEOUT (seconds per capped attempt, default 75), INSTALL_TRIES
# (attempts in all, default 3), SUDO (default `sudo`; used to kill a stale
# apt-get, to run `dpkg --configure -a` in case the kill landed mid-install, and
# to move apt sources aside), APT_SOURCES_DIR (default /etc/apt/sources.list.d;
# overridable for tests).
set -u

TIMEOUT="${INSTALL_TIMEOUT:-75}"
TRIES="${INSTALL_TRIES:-3}"
SUDO="${SUDO:-sudo}"
APT_SOURCES_DIR="${APT_SOURCES_DIR:-/etc/apt/sources.list.d}"

if [ -d "$APT_SOURCES_DIR" ]; then
  for f in "$APT_SOURCES_DIR"/*.list "$APT_SOURCES_DIR"/*.sources; do
    [ -f "$f" ] || continue
    grep -q 'packages\.microsoft\.com' "$f" 2>/dev/null || continue
    if $SUDO mv "$f" "$f.disabled-by-install-chromium"; then
      echo "Moved aside apt source $f: not needed for Chromium; the runner's Microsoft mirror can answer 403 and fail apt-get update" >&2
    else
      echo "Warning: could not move aside apt source $f; continuing." >&2
    fi
  done
fi

attempt=1
while :; do
  if [ "$attempt" -ge "$TRIES" ]; then
    npx playwright install --with-deps chromium
    exit $?
  fi
  if timeout "$TIMEOUT" npx playwright install --with-deps chromium; then
    exit 0
  fi
  echo "Chromium install attempt $attempt did not finish in ${TIMEOUT}s (or failed); trying again." >&2
  $SUDO pkill -x apt-get >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    pgrep -x apt-get >/dev/null 2>&1 || break
    sleep 1
  done
  $SUDO dpkg --configure -a >/dev/null 2>&1 || true
  attempt=$((attempt + 1))
done
