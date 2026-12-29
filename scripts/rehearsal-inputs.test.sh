#!/usr/bin/env bash
# Tests for rehearsal-inputs.py. Temporary git repos, no network.
#
#   ./scripts/rehearsal-inputs.test.sh
#   PYTHON=python3.12 ./scripts/rehearsal-inputs.test.sh
set -u

here="$(cd "$(dirname "$0")" && pwd)"
PYTHON="${PYTHON:-python3}"
script="$here/rehearsal-inputs.py"
fails=0
tmp="$(mktemp -d)"
trap 'chmod -R u+w "$tmp" && rm -r "$tmp"' EXIT

export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: expected '$2', got '$3'"; fails=$((fails + 1)); fi
}

put() { # path content
  mkdir -p "$(dirname "$1")"
  printf '%s\n' "$2" >"$1"
}

commit() { git add -A && git commit -qm "${1:-change}"; }

hash_of() { "$PYTHON" "$script" hash --head "${1:-HEAD}" --base "${2:-main}" --salt "${3:-project}" 2>/dev/null; }

# A fresh repo: main holds the base, `pr` is checked out with nothing changed.
new_repo() {
  repo="$(mktemp -d "$tmp/repo.XXXXXX")"
  cd "$repo" || exit 1
  git init -q
  git symbolic-ref HEAD refs/heads/main
  put .github/workflows/ci.yml 'name: CI'
  put scripts/rehearsal-inputs.py '# the script'
  put README.md 'readme'
  put backend/alembic.ini '[alembic]'
  put backend/requirements.txt 'alembic'
  put backend/constraints.txt 'alembic==1'
  put backend/pyproject.toml '[tool.ruff]'
  put backend/migrations/README.md 'notes'
  put backend/migrations/versions/0001_first.py 'from alembic import op
import shapes


def upgrade():
    import lazy'
  put backend/migrations/env.py 'from typing import TYPE_CHECKING

from models import Base

if TYPE_CHECKING:
    import typed_only'
  put backend/models.py 'from pkg import sub
import deep.er.leaf
import sqlalchemy'
  put backend/pkg/__init__.py ''
  put backend/pkg/sub.py 'from . import sibling
from .other import thing
from ..top import value'
  put backend/pkg/sibling.py ''
  put backend/pkg/other.py 'thing = 1'
  put backend/top.py 'value = 1'
  put backend/deep/__init__.py ''
  put backend/deep/er/__init__.py ''
  put backend/deep/er/leaf.py ''
  put backend/shapes.py ''
  put backend/lazy.py ''
  put backend/typed_only.py ''
  put backend/unused.py ''
  commit base
  git checkout -qb pr
  before="$(hash_of)"
}

# A hash that could not be computed is empty, which must not count as different.
differs() { # name old new
  check "$1" different "$([ -n "$3" ] && [ "$3" != "$2" ] && echo different || echo "same or empty")"
}

changes() { # name file
  new_repo
  put "$2" '# edited'
  commit
  differs "$1 changes the hash" "$before" "$(hash_of)"
}

keeps() { # name file
  new_repo
  put "$2" '# edited'
  commit
  check "$1 keeps the hash" "$before" "$(hash_of)"
}

new_repo
check "the hash is one sha256 hex digest" yes "$(printf '%s' "$before" | grep -qxE '[0-9a-f]{64}' && echo yes || echo "no: $before")"
check "the same inputs give the same hash" "$before" "$(hash_of)"
differs "another salt changes the hash" "$before" "$(hash_of HEAD main other)"
put backend/shapes.py '# not committed'
check "the working tree is not read" "$before" "$(hash_of)"

keeps "a push that touches no input" frontend/App.jsx
keeps "an unimported module" backend/unused.py
keeps "a migrations note" backend/migrations/README.md

changes "a new migration" backend/migrations/versions/0002_second.py
changes "an edited migration" backend/migrations/versions/0001_first.py
changes "env.py" backend/migrations/env.py
changes "the mako template" backend/migrations/script.py.mako
changes "alembic.ini" backend/alembic.ini
changes "pyproject.toml" backend/pyproject.toml
changes "requirements.txt" backend/requirements.txt
changes "constraints.txt" backend/constraints.txt
changes "ci.yml" .github/workflows/ci.yml
changes "the script itself" scripts/rehearsal-inputs.py
changes "a module a migration imports" backend/shapes.py
changes "a module imported inside a function" backend/lazy.py
changes "a TYPE_CHECKING import" backend/typed_only.py
changes "a module env.py imports" backend/models.py
changes "a submodule imported by from-import" backend/pkg/sub.py
changes "a parent package __init__" backend/pkg/__init__.py
changes "a relative from-dot import" backend/pkg/sibling.py
changes "a relative from-module import" backend/pkg/other.py
changes "a two-dot relative import" backend/top.py
changes "a dotted import's leaf" backend/deep/er/leaf.py
changes "a dotted import's middle package" backend/deep/er/__init__.py

new_repo
git checkout -q main
put backend/migrations/versions/0002_base.py 'revision = "2"'
commit
git checkout -q pr
differs "a base migration changes the hash" "$before" "$(hash_of)"

new_repo
git checkout -q main
put backend/shapes.py '# base edit'
commit
git checkout -q pr
differs "a base edit of an imported module changes the hash" "$before" "$(hash_of)"

new_repo
git checkout -q main
put .github/workflows/ci.yml 'name: other'
commit
git checkout -q pr
check "ci.yml on the base alone keeps the hash" "$before" "$(hash_of)"

new_repo
git mv backend/shapes.py backend/shapes_moved.py
commit
differs "a git mv of an imported module changes the hash" "$before" "$(hash_of)"
new_repo
git mv backend/migrations/versions/0001_first.py backend/migrations/versions/0001_renamed.py
commit
differs "a git mv of a migration changes the hash" "$before" "$(hash_of)"

new_repo
listed="$("$PYTHON" "$script" hash --head HEAD --base main --list 2>/dev/null)"
check "--list exits zero" 0 "$?"
for line in "head backend/pyproject.toml" "head backend/shapes.py" "base backend/shapes.py" "head .github/workflows/ci.yml"; do
  check "--list names $line" yes "$(printf '%s\n' "$listed" | grep -qxF "$line" && echo yes || echo no)"
done
check "--list leaves out an unimported module" no "$(printf '%s\n' "$listed" | grep -q 'unused\.py' && echo yes || echo no)"
check "--list prints no digest" no "$(printf '%s\n' "$listed" | grep -qxE '[0-9a-f]{64}' && echo yes || echo no)"

fails_to_hash() { # name head base
  out="$("$PYTHON" "$script" hash --head "$2" --base "$3" 2>/dev/null)"
  status=$?
  check "$1 exits non-zero with no stdout" "yes:" "$([ "$status" -ne 0 ] && echo yes || echo no):$out"
}

new_repo
fails_to_hash "an unreadable head" nope main
fails_to_hash "an unreadable base" HEAD origin/nope
put backend/shapes.py 'def broken(:'
commit
fails_to_hash "a module that does not parse" HEAD main
new_repo
git rm -qr backend/migrations/versions
commit
fails_to_hash "a head without migrations/versions" HEAD main
fails_to_hash "a base without migrations/versions" main HEAD

# A link or submodule under backend/ can drop code out of the inputs unseen.
new_repo
ln -s top.py backend/linked.py
commit
fails_to_hash "a symlinked file under backend/" HEAD main
fails_to_hash "a symlink on the base alone" main HEAD
new_repo
ln -s pkg backend/linked_pkg
commit
fails_to_hash "a symlinked package directory under backend/" HEAD main
new_repo
git update-index --add --cacheinfo "160000,$(git rev-parse HEAD),backend/vendored"
git commit -qm gitlink
fails_to_hash "a submodule under backend/" HEAD main
new_repo
ln -s README.md linked.md
commit
check "a symlink outside backend/ keeps the hash" "$before" "$(hash_of)"

# decide
cd "$tmp" || exit 1
runs=https://github.com/o/r/actions/runs
p=neon-rehearsal-pr7-
h="$(printf 'a%.0s' {1..64})"
other="$(printf 'b%.0s' {1..64})"

decide() { "$PYTHON" "$script" decide "$@" 2>"$tmp/reason"; }
says() { # name expected matched-key [hash] [attempt] [prefix]
  out="$(decide --matched-key "$3" --prefix "${6-$p}" --hash "${4-$h}" --attempt "${5-1}" --runs-url "$runs")"
  check "$1" "rehearse=$2 exit 0" "$out exit $?"
}
reason_has() { # name text
  check "$1" yes "$(grep -qF -- "$2" "$tmp/reason" && echo yes || echo "no: $(cat "$tmp/reason")")"
}

says "a passed key with the same hash skips" false "${p}4242-1-passed-$h"
reason_has "the skip reason rebuilds the passed run's URL" "$runs/4242"
says "a pass from a later attempt counts" false "${p}4242-3-passed-$h"
says "another hash rehearses" true "${p}4242-1-passed-$other"
reason_has "a changed hash names the last passed run" "$runs/4242"
says "a started key (failed or cancelled run) rehearses" true "${p}4243-1-started"
reason_has "a started key names the unfinished run" "$runs/4243"
says "no matched key (cache miss) rehearses" true ""
says "a garbage key rehearses" true "nonsense"
says "another PR's key rehearses" true "neon-rehearsal-pr70-4242-1-passed-$h"
says "a key with something before it rehearses" true "x${p}4242-1-passed-$h"
says "a key with something after it rehearses" true "${p}4242-1-passed-$h-x"
says "a key with a trailing newline rehearses" true "${p}4242-1-passed-$h
"
says "a key with no run id rehearses" true "${p}-1-passed-$h"
says "a run id that is not digits rehearses" true "${p}42/../x-1-passed-$h"
says "a key with no attempt rehearses" true "${p}4242-passed-$h"
says "a passed key with no hash rehearses" true "${p}4242-1-passed-"
says "a short hash rehearses" true "${p}4242-1-passed-abc" abc
says "an empty hash rehearses" true "${p}4242-1-passed-$h" ""
says "an empty prefix rehearses" true "4242-1-passed-$h" "$h" 1 ""
says "a prefix with no PR number rehearses" true "neon-rehearsal-pr-4242-1-passed-$h" "$h" 1 "neon-rehearsal-pr-"
says "a re-run rehearses" true "${p}4242-1-passed-$h" "$h" 2
says "an empty attempt rehearses" true "${p}4242-1-passed-$h" "$h" ""

check "no arguments rehearses" "rehearse=true exit 0" "$(decide) exit $?"
check "a flag without a value rehearses" "rehearse=true exit 0" "$(decide --matched-key k --hash) exit $?"
check "an unknown flag rehearses" "rehearse=true exit 0" "$(decide --bogus) exit $?"
check "an abbreviated flag rehearses" "rehearse=true exit 0" "$(decide --matched "${p}1-1-passed-$h" --prefix "$p" --hash "$h" --attempt 1 --runs-url "$runs") exit $?"
check "--help rehearses" "rehearse=true exit 0" "$(decide --help) exit $?"

# settled: has production had time to run the base's last migration?
settled() { "$PYTHON" "$script" settled "$@" 2>"$tmp/reason"; }
is_settled() { # name expected base [seconds]
  out="$(settled --base "$3" --seconds "${4-3600}")"
  check "$1" "settled=$2 exit 0" "$out exit $?"
}
ago() { echo "@$(($(date +%s) - $1)) +0000"; }
# A repo whose last change to migrations/versions was committed $1 seconds ago.
aged_repo() {
  repo="$(mktemp -d "$tmp/repo.XXXXXX")"
  cd "$repo" || exit 1
  git init -q
  git symbolic-ref HEAD refs/heads/main
  put backend/migrations/versions/0001_first.py 'revision = "1"'
  git add -A && GIT_COMMITTER_DATE="$(ago "$1")" git commit -qm base
}

aged_repo 7200
is_settled "a migration from two hours ago is settled" true main
put README.md 'just now'
commit
is_settled "a newer commit that touches no migration keeps it settled" true main

aged_repo 60
is_settled "a migration from a minute ago is not settled" false main
reason_has "the reason names the age rule" "3600"
put README.md 'just now'
GIT_COMMITTER_DATE="$(ago 0)" commit
is_settled "an older migration under a newer commit is still not settled" false main

aged_repo 7200
git rm -q backend/migrations/versions/0001_first.py
commit
is_settled "a migration removed just now is not settled" false main

# A merge commit brings in an old branch commit: the merge is what counts.
aged_repo 90000
git checkout -qb feature
put backend/migrations/versions/0002_second.py 'revision = "2"'
git add -A && GIT_COMMITTER_DATE="$(ago 80000)" git commit -qm feature
git checkout -q main
git merge -q --no-ff -m merge feature
is_settled "a migration merged just now is not settled" false main

aged_repo -7200
is_settled "a commit dated in the future is not settled" false main

aged_repo 7200
is_settled "an unreadable base is not settled" false origin/nope
is_settled "a base that looks like an option is not settled" false --all
is_settled "zero seconds is not settled" false main 0
is_settled "seconds that are no number is not settled" false main soon
check "settled without arguments is not settled" "settled=false exit 0" "$(settled) exit $?"
new_repo
git rm -qr backend/migrations/versions
git commit -qm gone
git checkout -q --orphan empty
git rm -qrf .
put README.md 'no migrations ever'
commit
is_settled "a base that never had a migration is not settled" false empty

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
