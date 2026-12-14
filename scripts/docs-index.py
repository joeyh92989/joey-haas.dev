#!/usr/bin/env python3
"""docs-index: validate and index a repo's planning docs.

Stdlib only, Python 3.9+. Never calls git, gh or the network.

    python3 docs-index.py [--repo PATH] check|write
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Tuple
from urllib.parse import quote

TYPES = ("design", "plan", "spike-card", "spike-findings", "review", "brief", "note")
STATUSES = ("planned", "active", "done", "superseded", "dropped")
ADR_STATUSES = ("accepted", "superseded", "deprecated")

PLANNING = "docs/planning"
ADR_DIR = "docs/adr"
CONFIG = PLANNING + "/.docs-index.json"

DOC_NAME = re.compile(r"^(\d{4}-\d{2}-\d{2})-.+\.md$")
ADR_NAME = re.compile(r"^(\d{4})-.+\.md$")
KEY_LINE = re.compile(r"^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$")
INT = re.compile(r"^\d+$")
ADR_NUM_PREFIX = re.compile(r"^\d{4}[.:]?\s+")


@dataclass
class Problem:
    path: str
    line: int
    msg: str

    def __str__(self) -> str:
        return "%s:%d: %s" % (self.path, self.line, self.msg)


@dataclass
class Doc:
    rel: str
    date: str
    title: str
    fields: dict
    lines: dict
    has_fm: bool = True


@dataclass
class Adr:
    rel: str
    number: int
    title: str
    fields: dict
    lines: dict
    has_fm: bool = True


def _unquote(v: str) -> str:
    v = v.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        return v[1:-1]
    return v


def _split(text: str) -> List[str]:
    if text.startswith("\ufeff"):
        text = text[1:]
    return [ln.rstrip("\r") for ln in text.split("\n")]


def _frontmatter_end(lines: List[str]) -> int:
    """Index of the closing '---' line; -1 if none; -2 if no block opens."""
    if not lines or lines[0] != "---":
        return -2
    for i in range(1, len(lines)):
        if lines[i] == "---":
            return i
    return -1


def parse_frontmatter(
    text: str,
) -> Tuple[Dict[str, object], Dict[str, int], List[Tuple[int, str]]]:
    """Return (fields, key_lines, errors); ({}, {}, []) when no frontmatter."""
    lines = _split(text)
    end = _frontmatter_end(lines)
    if end == -2:
        return {}, {}, []
    if end == -1:
        return {}, {}, [(1, "frontmatter opened with --- but never closed")]
    fields: Dict[str, object] = {}
    key_lines: Dict[str, int] = {}
    errors: List[Tuple[int, str]] = []
    for i in range(1, end):
        raw = lines[i]
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        m = KEY_LINE.match(raw)
        if not m:
            errors.append((i + 1, "unparseable frontmatter line: %r" % raw))
            continue
        key, val = m.group(1), m.group(2).strip()
        if key in fields:
            errors.append((i + 1, "duplicate key %r" % key))
            continue
        if val.startswith("[") and val.endswith("]"):
            inner = val[1:-1].strip()
            value = [_unquote(p) for p in inner.split(",")] if inner else []
            value = [p for p in value if p != ""]
        else:
            value = _unquote(val)
        fields[key] = value
        key_lines[key] = i + 1
    return fields, key_lines, errors


def _title(text: str, stem: str) -> str:
    lines = _split(text)
    end = _frontmatter_end(lines)
    body = lines[end + 1:] if end >= 0 else lines
    for ln in body:
        if ln.startswith("# "):
            return ln[2:].strip()
    return stem


def _read(p: Path) -> str:
    return p.read_bytes().decode("utf-8", errors="replace")


def _cutover(repo: Path, problems: List[Problem]):
    p = repo / CONFIG
    if not p.is_file():
        return None
    try:
        val = json.loads(p.read_bytes().decode("utf-8-sig", errors="replace")).get("cutover")
    except (ValueError, AttributeError):
        problems.append(Problem(CONFIG, 1, "invalid JSON config"))
        return None
    if not isinstance(val, str) or not re.match(r"^\d{4}-\d{2}-\d{2}$", val):
        problems.append(Problem(CONFIG, 1, "cutover must be a YYYY-MM-DD string"))
        return None
    return val


def load(repo: Path) -> Tuple[List[Doc], List[Adr], List[str], List[Problem]]:
    """Return (docs, adrs, other_folders, problems)."""
    repo = Path(repo)
    docs: List[Doc] = []
    adrs: List[Adr] = []
    others: List[str] = []
    problems: List[Problem] = []
    pdir = repo / PLANNING
    if pdir.is_dir():
        for p in sorted(pdir.iterdir(), key=lambda x: x.name):
            if p.is_dir():
                # only folders a clean checkout also has: no dot-folders, no mockups,
                # and only those holding at least one .md file
                if (not p.name.startswith(".") and p.name != "mockups"
                        and any(p.rglob("*.md"))):
                    others.append(p.name)
                continue
            if p.suffix != ".md" or p.name == "INDEX.md":
                continue
            rel = "%s/%s" % (PLANNING, p.name)
            text = _read(p)
            fields, lines, errs = parse_frontmatter(text)
            m = DOC_NAME.match(p.name)
            if not m:
                problems.append(Problem(rel, 1, "filename must match YYYY-MM-DD-*.md"))
            has_fm = bool(lines) or (_frontmatter_end(_split(text)) >= 0)
            if not has_fm:
                if not errs:
                    problems.append(Problem(rel, 1, "missing frontmatter block"))
            for ln, msg in errs:
                problems.append(Problem(rel, ln, msg))
            docs.append(Doc(rel, m.group(1) if m else "", _title(text, p.stem),
                            fields, lines, has_fm))
    adir = repo / ADR_DIR
    if adir.is_dir():
        for p in sorted(adir.iterdir(), key=lambda x: x.name):
            if not p.is_file() or p.suffix != ".md" or p.name.lower() in ("readme.md", "index.md"):
                continue
            rel = "%s/%s" % (ADR_DIR, p.name)
            m = ADR_NAME.match(p.name)
            if not m:
                problems.append(Problem(rel, 1, "ADR filename must match NNNN-*.md"))
                continue
            text = _read(p)
            fields, lines, errs = parse_frontmatter(text)
            has_fm = bool(lines) or (_frontmatter_end(_split(text)) >= 0)
            if not has_fm and not errs:
                problems.append(Problem(rel, 1, "missing frontmatter block"))
            for ln, msg in errs:
                problems.append(Problem(rel, ln, msg))
            adrs.append(Adr(rel, int(m.group(1)), _title(text, p.stem), fields, lines, has_fm))
    return docs, adrs, sorted(others), problems


def _as_list(v):
    return v if isinstance(v, list) else [v]


def _ref_ok(v, allow_none: bool) -> bool:
    items = _as_list(v)
    if allow_none and v == "none":
        return True
    return bool(items) and all(isinstance(i, str) and INT.match(i) for i in items)


def _check_doc(d: Doc, repo: Path, cutover, out: List[Problem]) -> None:
    f, ln = d.fields, d.lines

    def at(key: str) -> int:
        return ln.get(key, 1)

    def add(key: str, msg: str) -> None:
        out.append(Problem(d.rel, at(key), msg))

    typ = f.get("type")
    if typ not in TYPES:
        add("type", "type must be one of %s (got %r)" % (", ".join(TYPES), typ))
    status = f.get("status")
    if status not in STATUSES:
        add("status", "status must be one of %s (got %r)" % (", ".join(STATUSES), status))
    after = bool(cutover) and bool(d.date) and d.date >= cutover
    if after and typ != "note" and "issue" not in f:
        add("issue", "issue is required after the cutover (use 'issue: none' if there is none)")
    for key in ("issue", "epic", "pr"):
        if key in f and not _ref_ok(f[key], key == "issue"):
            add(key, "%s must be an int, a list of ints%s (got %r)"
                % (key, ", or none" if key == "issue" else "", f[key]))
    if after and status == "done" and typ in ("design", "plan") and "pr" not in f:
        add("status", "status done on a %s needs a pr" % typ)
    if status == "superseded" and "superseded_by" not in f:
        add("status", "status superseded needs superseded_by")
    for key in ("supersedes", "superseded_by"):
        for target in _as_list(f.get(key, [])):
            if isinstance(target, str) and "/" in target:
                add(key, "%s must be a bare filename (got %r)" % (key, target))
            elif not isinstance(target, str) or not (repo / PLANNING / target).is_file():
                add(key, "%s points at %r, which is not in %s/" % (key, target, PLANNING))


def _check_adrs(adrs: List[Adr], repo: Path, out: List[Problem]) -> None:
    expected = 1
    seen = set()
    for a in sorted(adrs, key=lambda x: (x.number, x.rel)):
        if a.number in seen or a.number != expected:
            out.append(Problem(a.rel, 1, "ADR numbering must run 1..N without gaps or duplicates "
                               "(expected %04d, got %04d)" % (expected, a.number)))
        if a.number not in seen:
            expected = a.number + 1
        seen.add(a.number)
    for a in adrs:
        if not a.has_fm:
            continue
        f, ln = a.fields, a.lines
        status = f.get("status")
        if status not in ADR_STATUSES:
            out.append(Problem(a.rel, ln.get("status", 1), "ADR status must be one of %s (got %r)"
                               % (", ".join(ADR_STATUSES), status)))
        if "superseded_by" in f:
            t = f["superseded_by"]
            if isinstance(t, str) and "/" in t:
                out.append(Problem(a.rel, ln["superseded_by"],
                                   "superseded_by must be a bare filename (got %r)" % (t,)))
            elif not isinstance(t, str) or not (repo / ADR_DIR / t).is_file():
                out.append(Problem(a.rel, ln["superseded_by"],
                                   "superseded_by points at %r, which is not in %s/" % (t, ADR_DIR)))
        if "plan" in f:
            t = f["plan"]
            if isinstance(t, str) and (t.startswith("/") or ".." in Path(t).parts):
                out.append(Problem(a.rel, ln["plan"],
                                   "plan path %r must be repo-relative, without '..'" % (t,)))
            elif not isinstance(t, str) or not (repo / t).is_file():
                out.append(Problem(a.rel, ln["plan"], "plan path %r does not exist" % (t,)))


HEADER = "<!-- generated by docs-index; do not edit -->"
TABLE_HEAD = ["| Date | Title | Type | Status | Issue | Epic |", "|---|---|---|---|---|---|"]


def _nfc(v: str) -> str:
    return unicodedata.normalize("NFC", v)


def _cell(v: str) -> str:
    """Escape text for a markdown table cell or link text; empty becomes '-'."""
    v = _nfc(str(v))
    for ch in ("\\", "[", "]", "|"):
        v = v.replace(ch, "\\" + ch)
    return v or "-"


def _link(text: str, prefix: str, rel: str) -> str:
    return "[%s](%s%s)" % (_cell(text), prefix, quote(_nfc(rel.split("/")[-1]), safe="/."))


def _ref_cell(f: dict, key: str) -> str:
    if key not in f:
        return "-"
    v = f[key]
    if v == "none":
        return "untracked"
    return _cell(", ".join("#%s" % i for i in _as_list(v)))


def _epics(d: Doc) -> List[int]:
    v = d.fields.get("epic")
    if v is None or v == "none":
        return []
    return sorted({int(i) for i in _as_list(v) if isinstance(i, str) and INT.match(i)})


def _newest_first(docs: List[Doc]) -> List[Doc]:
    docs = sorted(docs, key=lambda d: d.rel)
    return sorted(docs, key=lambda d: d.date, reverse=True)  # stable: ties stay by filename


def _doc_table(docs: List[Doc]) -> List[str]:
    rows = list(TABLE_HEAD)
    for d in docs:
        link = _link(d.title, "", d.rel)
        rows.append("| %s | %s | %s | %s | %s | %s |" % (
            _cell(d.date), link, _cell(d.fields.get("type", "")), _cell(d.fields.get("status", "")),
            _ref_cell(d.fields, "issue"), _ref_cell(d.fields, "epic")))
    return rows


def render_index(docs: List[Doc], adrs: List[Adr], other_folders: List[str]) -> str:
    """Deterministic INDEX.md text: independent of the order of the inputs."""
    ok = [d for d in docs if d.has_fm and d.date and d.fields.get("status") in STATUSES]
    out: List[str] = [HEADER, ""]

    def section(title: str, body: List[str]) -> None:
        out.append("## " + title)
        out.append("")
        out.extend(body or ["_None._"])
        out.append("")

    open_docs = _newest_first([d for d in ok if d.fields["status"] in ("planned", "active")])
    section("Open", _doc_table(open_docs) if open_docs else [])

    rows = ["| Number | Title | Status |", "|---|---|---|"]
    ok_adrs = sorted((a for a in adrs if a.has_fm), key=lambda a: (a.number, a.rel))
    for a in ok_adrs:
        title = ADR_NUM_PREFIX.sub("", a.title) or a.title
        rows.append("| %04d | %s | %s |" % (
            a.number, _link(title, "../adr/", a.rel), _cell(a.fields.get("status", ""))))
    section("Decisions", rows if ok_adrs else [])

    done = [d for d in ok if d.fields["status"] == "done"]
    groups: Dict[int, List[Doc]] = {}
    no_epic: List[Doc] = []
    for d in done:
        eps = _epics(d)
        for e in eps:
            groups.setdefault(e, []).append(d)
        if not eps:
            no_epic.append(d)
    body: List[str] = []
    for e in sorted(groups):
        body += ["### Epic #%d" % e, ""] + _doc_table(_newest_first(groups[e])) + [""]
    if no_epic:
        body += ["### No epic", ""] + _doc_table(_newest_first(no_epic)) + [""]
    section("By epic", body[:-1])

    gone = _newest_first([d for d in ok if d.fields["status"] in ("superseded", "dropped")])
    section("Superseded / dropped", _doc_table(gone) if gone else [])

    section("Other folders", ["- %s/" % n for n in sorted(other_folders)])
    return "\n".join(out[:-1]) + "\n"


def _index_problem(repo: Path, docs, adrs, others, problems: List[Problem]) -> None:
    rel = PLANNING + "/INDEX.md"
    p = repo / rel
    want = render_index(docs, adrs, others)
    have = p.read_bytes().decode("utf-8", errors="replace") if p.is_file() else None
    if have != want:
        problems.append(Problem(rel, 1, "INDEX.md is out of date; run docs-index write"))


def check(repo: Path) -> List[Problem]:
    repo = Path(repo)
    docs, adrs, _others, problems = load(repo)
    cutover = _cutover(repo, problems)
    for d in docs:
        if d.has_fm:
            _check_doc(d, repo, cutover, problems)
    _check_adrs(adrs, repo, problems)
    if (repo / PLANNING).is_dir():
        _index_problem(repo, docs, adrs, _others, problems)
    return problems


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="docs-index")
    ap.add_argument("--repo", default=".")
    ap.add_argument("command", choices=("check", "write"))
    args = ap.parse_args(argv)
    repo = Path(args.repo)
    if args.command == "check":
        probs = check(repo)
        for p in probs:
            print(str(p))
        return 1 if probs else 0
    if not (repo / PLANNING).is_dir():
        print("no %s in %s" % (PLANNING, repo), file=sys.stderr)
        return 2
    docs, adrs, others, _ = load(repo)
    rel = PLANNING + "/INDEX.md"
    target = repo / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(render_index(docs, adrs, others).encode("utf-8"))
    print(rel)
    return 0


if __name__ == "__main__":
    sys.exit(main())
