"""코드가 바뀌었을 때 표현에서 무엇을 다시 봐야 하는지 찾는다. 아무것도 고치지 않는다.

Git Diff → 바뀐 함수 → 그 함수에 기댄 주장 → 낡음 판정 → 관계로 닿는 개체 → 고칠 제안
"""

from __future__ import annotations

import collections
import difflib
import fnmatch
from typing import Any

from . import manifest
from .build import Built, Lock, _manifest_text, build, context, read_lock
from .claims import FRESHNESS, all_claims
from .query import VIEWS
from .sources import NotFound, Tree, git, python_calls, python_symbols
from .store import Snapshot
from .workspace import Project

CODE = (".py", ".js", ".ts", ".tsx", ".json", ".yaml", ".yml", ".toml", ".sql")


def _try_read(tree: Tree, path: str) -> str:
    try:
        return tree.read(path)
    except (NotFound, UnicodeDecodeError):
        return ""


def _changed_files(before: Tree, after: Tree) -> list[dict[str, str]]:
    target = [after.commit] if after.revision else []
    rows = git(before.repo, "diff", "--relative", "--name-status", "-M", before.commit, *target).splitlines()
    out = []
    for row in rows:
        state, *paths = row.split("\t")
        out.append({"path": paths[-1], "state": {"A": "added", "D": "removed", "M": "modified", "R": "moved"}.get(state[0], state)})
        if len(paths) == 2:
            out[-1]["from"] = paths[0]
    if not after.revision:
        new = git(before.repo, "ls-files", "--others", "--exclude-standard").splitlines()
        out += [{"path": p, "state": "added"} for p in new]
    return out


def _changed_symbols(before: str, after: str) -> list[dict[str, Any]]:
    a, b = python_symbols(before), python_symbols(after)
    rows = []
    for name in sorted(a.keys() | b.keys()):
        if name not in a:
            rows.append({"symbol": name, "state": "added", "lines": [*b[name][:2]]})
        elif name not in b:
            rows.append({"symbol": name, "state": "removed"})
        elif a[name][2] != b[name][2]:
            rows.append({"symbol": name, "state": "modified", "lines": [*b[name][:2]]})
    return rows


def _proposal(claim: dict[str, Any], path: str, old: str, new: str, files: dict[str, str]) -> dict[str, Any]:
    """사람이나 에이전트가 고를 다음 행동. 도구가 확인한 만큼만 말한다."""
    fresh = claim["freshness"]
    if "found" in fresh:
        return {"action": "accept_value" if fresh["why"].startswith("원본의 값이") else "rewrite_value", "value": fresh["found"], "verified": "value"}
    if fresh["state"] == "review_required":
        return {"action": "review", "hint": "뜻이 그대로면 accept, 아니면 값을 고친다"}
    if "match" in claim:
        first = claim["match"].strip("\n").splitlines()[0].strip()
        lines = [line.strip() for line in new.splitlines() if line.strip()]
        previous = [line.strip() for line in old.splitlines() if first in line]
        wanted = previous[0] if previous else first
        near = difflib.get_close_matches(wanted, lines, n=1, cutoff=0.6)
        if near:
            return {"action": "rewrite", "match": near[0], "verified": "reference", "hint": "비슷한 줄이다. 뜻이 같은지는 확인하지 않았다"}
        for other, text in files.items():
            if other != path and claim["match"] in text:
                return {"action": "move_source", "path": other, "verified": "reference"}
    return {"action": "remove_or_rewrite", "hint": "근거가 사라졌다. 이 사실이 아직 맞는지 확인한다"}


Function = tuple[str, str]  # (파일, 이름)


def _callers(changed: set[Function], texts: dict[str, str], hops: int = 0) -> dict[Function, Function]:
    """바뀐 함수와, hops 번까지 거슬러 그 함수를 부르는 함수들. 값은 그 끝에 있는 바뀐 함수다.

    기본은 0 이다. 실제 커밋으로 재 보니 1 은 더 찾는 것이 없었고, 2 는 하나를 더 찾는 대신 헛것이 많이 늘었다.
    이름으로만 어림한다. 같은 파일이거나, 부르는 쪽 파일에 불리는 쪽 파일의 이름이 나올 때만 잇는다.
    """
    calls = {(path, name): names for path, text in texts.items() for name, names in python_calls(text).items()}
    found = {f: f for f in changed}
    front = set(changed)
    for _ in range(hops):
        following = {}
        for path, name in front:
            short, module = name.rpartition(".")[2], path.rpartition("/")[2].removesuffix(".py")
            for caller, names in calls.items():
                if caller not in found and short in names and (caller[0] == path or module in texts[caller[0]]):
                    following[caller] = found[path, name]
        found |= following
        front = set(following)
    return found


def _reach(snapshot: Snapshot, start: set[str], depth: int = 3) -> dict[str, dict[str, Any]]:
    """바뀐 개체에서 데이터, 호출, 모델, 판의 관계로 닿는 개체. 순서만 이어진 것은 넣지 않는다."""
    found: dict[str, dict[str, Any]] = {}
    front = sorted(start)
    for distance in range(1, depth + 1):
        following = []
        for current in front:
            for kind, way, through in VIEWS["impact"]:
                if through == "order":
                    continue
                for r in snapshot.out[current] if way == ">" else snapshot.into[current]:
                    other = r["to"] if way == ">" else r["from"]
                    skip = other in start or other in found or other.startswith("component:")
                    if r["type"] != kind or skip or snapshot.entities.get(other, {}).get("kind") == "step":
                        continue
                    found[other] = {"id": other, "via": r.get("role", through) if through == "uses" else through, "from": current, "depth": distance}
                    following.append(other)
        front = following
    return found


def drift(project: Project, base: str | None = None, head: str | None = None, lock: Lock | None = None) -> dict[str, Any]:
    """base 를 주면 그 커밋의 표현을 받아들인 것으로 보고, 주지 않으면 선언 파일 옆의 잠금과 견준다.

    선언 파일은 두 판에 같은 것을 쓴다. 코드만 바뀌고 표현은 아직 고치지 않은 상태를 보려는 것이기 때문이다.
    """
    accepted, accepted_base = read_lock(project)
    raw = lambda: manifest.load(_manifest_text(context(project, head), project.manifest))
    if base:
        accepted = build(project, base, lock={}, raw=raw()).now
    base = base or accepted_base
    if lock is not None:
        accepted = lock
    built: Built = build(project, head, lock=accepted, raw=raw())
    main = next(iter(project.repos))
    after = built.ctx.trees[main]
    before = Tree(after.repo, base) if base else None

    snapshot = Snapshot(built.doc)
    sources = snapshot.sources
    files = _changed_files(before, after) if before else []
    names = {f["path"] for f in files}
    texts = {p: _try_read(after, p) for p in names if p.endswith(CODE)}
    by_path: dict[str, set[str]] = collections.defaultdict(set)
    known_paths = {s["path"] for s in built.doc["sources"] if s["kind"] == "repo_file" and s["repo"] == main}
    claims, worst = [], {}
    total = 0
    for owner, key, claim in all_claims(built.doc):
        total += 1
        source = sources.get(claim.get("source", ""), {})
        if claim.get("symbol"):
            by_path[source.get("path", "")].add(claim["symbol"])
        state = claim["freshness"]["state"]
        if state not in ("stale", "review_required"):
            continue
        path = source.get("path", "")
        old = _try_read(before, path) if before and source.get("repo") == main else ""
        new = built.ctx._texts.get((source.get("repo", ""), path), "")
        row = {"claim": key, "state": state, "why": claim["freshness"]["why"], "path": path}
        row |= {k: claim[k] for k in ("symbol", "lines", "value") if k in claim}
        row["proposal"] = _proposal(claim, path, old, new, texts)
        claims.append(row)
        for eid in owner.split(" ")[1:3] if " " in owner else [owner]:
            worst[eid] = max(state, worst.get(eid, state), key=FRESHNESS.index)

    watched = (manifest.load(_manifest_text(context(project, head), project.manifest)).get("watch")) or []
    changed = []
    for file in files:
        path = file["path"]
        watching = path in known_paths or any(fnmatch.fnmatch(f"{main}:{path}", w) for w in watched)
        row = {**file, "in_model": path in known_paths, "watched": watching}
        if path.endswith(".py") and before:
            symbols = _changed_symbols(_try_read(before, file.get("from", path)), _try_read(after, path))
            covered = by_path.get(path, set())
            for symbol in symbols:
                symbol["in_model"] = any(c == symbol["symbol"] or c.startswith(symbol["symbol"] + ".") for c in covered)
            row["symbols"] = symbols
        changed.append(row)
    gaps = [
        {"path": f["path"], **{k: s[k] for k in ("symbol", "state", "lines") if k in s}}
        for f in changed
        if f["watched"]
        for s in f.get("symbols", [{"state": f["state"], "in_model": f["in_model"]}])  # 프롬프트나 설정은 파일째로
        if not s["in_model"]
    ]
    # 근거 코드는 그대로인데 그 코드가 부르는 함수가 바뀐 것. 낡았다고 하지 않고 따로 알린다
    touched = {(f["path"], s["symbol"]) for f in changed for s in f.get("symbols", []) if s["state"] != "removed"}
    read = lambda p: built.ctx._texts.get((main, p)) or _try_read(after, p)
    callers = _callers(touched, {p: read(p) for p in known_paths | names if p.endswith(".py")})
    through: dict[str, set[str]] = collections.defaultdict(set)
    for owner, _, claim in all_claims(built.doc):
        path = sources.get(claim.get("source", ""), {}).get("path", "")
        own = (path, claim.get("symbol", ""))
        for (place, name), end in callers.items():
            short = name.rpartition(".")[2]
            near = place == path or place.rpartition("/")[2].removesuffix(".py") in read(path) if short in built.ctx.names.get(id(claim), ()) else False
            if near and (place, name) != own and end != own:
                through[owner.split(" ")[1] if " " in owner else owner].add(end[1])
    by_call = [{"id": i, "name": snapshot.entities[i]["name"], "through": sorted(t)} for i, t in sorted(through.items()) if i not in worst]
    relations = _reach(snapshot, {i for i in worst if not i.startswith("run:")})
    runs = sorted(i for i in relations if i.startswith("run:"))
    count = collections.Counter(c["state"] for c in claims)
    return {
        "project": project.id,
        "base": base and Tree(after.repo, base).commit[:7],
        "head": after.commit[:7] + ("+dirty" if after.dirty else ""),
        "files": changed,
        "claims": claims,
        "entities": [{"id": i, "state": s, "name": snapshot.entities.get(i, {}).get("name")} for i, s in sorted(worst.items())],
        "may_be_affected": [{**v, "name": snapshot.entities[i]["name"]} for i, v in relations.items() if i not in runs],
        "calls_changed_code": by_call,
        "records_of_old_definition": runs,
        "not_in_model": gaps,
        "counts": {
            "claims": total,
            "stale": count["stale"],
            "review_required": count["review_required"],
            "untouched": total - sum(count.values()),
            "changed_files": len(files),
            "changed_files_in_model": sum(f["in_model"] for f in changed),
        },
    }

