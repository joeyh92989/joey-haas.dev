#!/usr/bin/env python3
"""Would a Neon migration rehearsal repeat one that already passed? (#1336)

  rehearsal-inputs.py hash --head <rev> --base <rev> [--salt <text>] [--list]
  rehearsal-inputs.py decide --marker <file> --hash <hex> --attempt <n>

Run from the repository root. `hash` reads git objects, never the working tree,
and exits non-zero with nothing on stdout when it cannot be sure of the inputs.
`decide` prints `rehearse=true|false` on stdout, the reason on stderr, and
always exits 0. Every doubt says true. See scripts/README.md. Stdlib, 3.9+.
"""

import argparse
import ast
import hashlib
import posixpath
import subprocess
import sys

BACKEND = "backend/"
MIGRATIONS = "backend/migrations/"
VERSIONS = "backend/migrations/versions/"
ENV_PY = "backend/migrations/env.py"
FILES = (
    "backend/alembic.ini",
    # Alembic also reads [tool.alembic] from here.
    "backend/pyproject.toml",
    "backend/requirements.txt",
    "backend/constraints.txt",
)
# Links and submodules.
UNREADABLE = ("120000", "160000")
# From the checked-out tree only: the rehearsal steps and this rule itself.
HEAD_FILES = (".github/workflows/ci.yml", "scripts/rehearsal-inputs.py")


def git(*args):
    """A git command's stdout, raising CalledProcessError when it fails."""
    return subprocess.run(["git", *args], check=True, stdout=subprocess.PIPE).stdout


def read_tree(rev):
    """{path: (mode, blob id)} for every file in the revision."""
    tree = (
        git("rev-parse", "--verify", "--end-of-options", rev + "^{tree}")
        .decode()
        .strip()
    )
    entries = {}
    for record in git("ls-tree", "-r", "-z", "--full-tree", tree).split(b"\0"):
        if not record:
            continue
        meta, path = record.split(b"\t", 1)
        mode, _, oid = meta.decode().split()
        entries[path.decode("utf-8", "surrogateescape")] = (mode, oid)
    return entries


def imported_names(path, source):
    """Every dotted module name `path` could be importing, as paths under backend/."""
    package = posixpath.dirname(path[len(BACKEND) :]).split("/")
    for node in ast.walk(ast.parse(source, path)):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield alias.name.split(".")
        elif isinstance(node, ast.ImportFrom):
            prefix = []
            if node.level:
                keep = len(package) - (node.level - 1)
                if keep < 0:
                    continue
                prefix = package[:keep]
            parts = prefix + (node.module.split(".") if node.module else [])
            yield parts
            # `from a import b`: b may be a submodule rather than a name in a.
            for alias in node.names:
                yield [*parts, alias.name]


def module_files(parts, tree):
    """The files under backend/ that importing `parts` would run."""
    for end in range(1, len(parts) + 1):
        stem = BACKEND + "/".join(parts[:end])
        for candidate in (stem + ".py", stem + "/__init__.py"):
            if candidate in tree:
                yield candidate


def import_closure(tree):
    """The migrations' Python files and every local module they reach by import."""
    queue = [
        p for p in tree if p == ENV_PY or (p.startswith(VERSIONS) and p.endswith(".py"))
    ]
    seen = set(queue)
    while queue:
        path = queue.pop()
        source = git("cat-file", "blob", tree[path][1])
        for parts in imported_names(path, source):
            for found in module_files(parts, tree):
                if found not in seen:
                    seen.add(found)
                    queue.append(found)
    return seen


def refuse(paths, tree):
    """Raise for the first of `paths` whose blob is not the code Python would run.

    A link's blob is only its target's name and a submodule has none, so a
    linked or vendored package would drop out of the inputs without a sound.
    """
    found = sorted(p for p in paths if tree[p][0] in UNREADABLE)
    if found:
        raise ValueError(f"symlink or submodule: {found[0]}")


def inputs(rev, extra=()):
    """Sorted (path, blob id) pairs of one revision's rehearsal inputs."""
    tree = read_tree(rev)
    refuse([p for p in tree if p.startswith(BACKEND)], tree)
    if not any(p.startswith(VERSIONS) for p in tree):
        raise ValueError(f"{rev} has no {VERSIONS}")
    paths = import_closure(tree)
    paths.update(p for p in tree if p.startswith(MIGRATIONS) and not p.endswith(".md"))
    paths.update(p for p in (*FILES, *extra) if p in tree)
    refuse(paths, tree)  # the extras, which are outside backend/
    return [(p, tree[p][1]) for p in sorted(paths)]


def run_hash(args):
    """Print the digest of both revisions' inputs, or with --list their paths."""
    entries = [("head", *e) for e in inputs(args.head, HEAD_FILES)]
    entries += [("base", *e) for e in inputs(args.base)]
    if args.list:
        for label, path, _ in entries:
            print(label, path)
        return
    digest = hashlib.sha256()
    for field in (args.salt, *(f for entry in entries for f in entry)):
        digest.update(field.encode("utf-8", "surrogateescape") + b"\0")
    print(digest.hexdigest())


def decide(marker, digest, attempt):
    """(rehearse, reason). False only for a pass of exactly these inputs."""
    if attempt != "1":
        return (
            True,
            f"attempt {attempt or 'unknown'} is a re-run, which always rehearses",
        )
    if not digest:
        return True, "the inputs could not be hashed"
    try:
        with open(marker, encoding="utf-8") as handle:
            words = handle.read(4096).split()
    except (OSError, ValueError):
        return True, "there is no readable marker from an earlier rehearsal of this PR"
    if len(words) == 2 and words[0] == "started":
        return True, f"the last rehearsal did not finish successfully: {words[1]}"
    if len(words) != 3 or words[0] != "passed":
        return True, "the marker is not in a known form"
    if words[1] != digest:
        return True, f"the inputs changed since the last pass: {words[2]}"
    return (
        False,
        f"nothing the rehearsal reads has changed since it passed in {words[2]}",
    )


class Parser(argparse.ArgumentParser):
    """An ArgumentParser that accepts no abbreviated flags.

    allow_abbrev=False so that a mistyped or cut-off flag is an error, which
    rehearses, rather than being read as whichever flag it happens to begin.
    """

    def __init__(self, *args, **kwargs):
        super().__init__(*args, allow_abbrev=False, **kwargs)


def run_decide(argv):
    """`decide`'s command line. Prints a verdict whatever goes wrong."""
    parser = Parser(prog="rehearsal-inputs.py decide", add_help=False)
    for flag in ("--marker", "--hash", "--attempt"):
        parser.add_argument(flag, required=True)
    try:
        args = parser.parse_args(argv)
        rehearse, reason = decide(args.marker, args.hash, args.attempt)
    except SystemExit:  # argparse has already said what was wrong
        rehearse, reason = True, "bad arguments"
    except Exception as error:  # any doubt rehearses
        rehearse, reason = True, f"could not decide: {error}"
    print(
        f"{'Rehearsing' if rehearse else 'Skipping the rehearsal'}: {reason}",
        file=sys.stderr,
    )
    print(f"rehearse={'true' if rehearse else 'false'}")


def main(argv):
    """Run one subcommand and return the exit status."""
    if argv[:1] == ["decide"]:
        run_decide(argv[1:])
        return 0
    parser = Parser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", required=True)
    hasher = commands.add_parser("hash")
    hasher.add_argument("--head", required=True)
    hasher.add_argument("--base", required=True)
    hasher.add_argument("--salt", default="")
    hasher.add_argument(
        "--list", action="store_true", help="print the input files, not the digest"
    )
    args = parser.parse_args(argv)
    try:
        run_hash(args)
    except (
        OSError,
        subprocess.CalledProcessError,
        SyntaxError,
        ValueError,
        RecursionError,
    ) as error:
        print(f"rehearsal-inputs: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
