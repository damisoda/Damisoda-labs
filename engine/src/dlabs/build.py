"""선언 파일과 원본에서 공통 표현 한 판을 만든다. 근거 대조와 낡음 판정도 여기서 한다."""

from __future__ import annotations

import datetime
import importlib.util
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import manifest
from .claims import all_claims
from .sources import NotFound, Tree, digest, find_anchor, read_file_pointer, read_pointer, sha256
from .workspace import Project

Lock = dict[str, dict[str, Any]]


@dataclass
class Context:
    """한 판을 만드는 동안의 원본. 수집기는 이것만 받는다."""

    project: Project
    trees: dict[str, Tree]
    _texts: dict[tuple[str, str], str] = field(default_factory=dict)
    names: dict[int, frozenset[str]] = field(default_factory=dict)  # 주장마다 근거 코드가 부르는 이름 (drift 가 쓴다)

    def text(self, repo: str, path: str) -> str:
        key = (repo, path)
        if key not in self._texts:
            self._texts[key] = self.trees[repo].read(path)
        return self._texts[key]

    def file(self, name: str) -> Path:
        path = self.project.files.get(name)
        if path is None or not path.is_file():
            raise NotFound(name)
        return path


def context(project: Project, revision: str | None = None) -> Context:
    """revision 은 첫 저장소의 판이다. 나머지 저장소는 작업 폴더를 읽는다."""
    trees = {rid: Tree(path, revision if i == 0 else None) for i, (rid, path) in enumerate(project.repos.items())}
    return Context(project, trees)


def _manifest_text(ctx: Context, path: Path) -> str:
    """선언 파일이 저장소 안에 있으면 코드와 같은 판에서 읽는다."""
    for tree in ctx.trees.values():
        root = tree.repo.resolve()
        if path.is_relative_to(root):
            return tree.read(str(path.relative_to(root)))
    return path.read_text(encoding="utf-8")


def load_collector(path: Path) -> Any:
    spec = importlib.util.spec_from_file_location(f"dlabs_collector_{path.stem}", path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _merge(raw: dict[str, Any], part: dict[str, Any], origin: str) -> None:
    for key in ("sources", "entities"):
        twice = set(raw.setdefault(key, {})) & set(part.get(key, {}))
        if twice:
            raise manifest.ManifestError(f"{origin}: 선언 파일과 겹치는 {key}: {sorted(twice)}")
        raw[key].update(part.get(key, {}))
    raw.setdefault("relations", []).extend(part.get("relations", []))


def _resolve_sources(doc: dict[str, Any], ctx: Context) -> dict[str, dict[str, Any]]:
    for source in doc["sources"]:
        try:
            if source["kind"] == "repo_file":
                source["sha256"] = sha256(ctx.text(source["repo"], source["path"]).encode())
                source["commit"] = ctx.trees[source["repo"]].commit
            elif source["kind"] == "file":
                source["sha256"] = sha256(ctx.file(source["path"]).read_bytes())
        except NotFound:
            source["missing"] = True
    return {s["id"]: s for s in doc["sources"]}


def _check(claim: dict[str, Any], source: dict[str, Any] | None, ctx: Context) -> str | None:
    """근거를 원본과 대조해 checks, lines, symbol 을 채우고 지문을 돌려준다."""
    claim["checks"] = []
    if source is None or source["kind"] not in ("repo_file", "file"):
        return None
    if source.get("missing"):
        if source["kind"] == "repo_file":
            claim["failed"] = "파일이 없다"
        return None
    local = source["kind"] == "file"
    try:
        if "pointer" in claim:
            if local:
                found = read_file_pointer(ctx.file(source["path"]), claim["pointer"])
            else:
                found = read_pointer(source["path"], ctx.text(source["repo"], source["path"]), claim["pointer"])
            claim["checks"].append("reference")
            if "value" in claim and claim["value"] != found:
                claim["failed"] = f"원본의 값은 {json.dumps(found, ensure_ascii=False)[:120]}"
            elif "value" in claim or claim.get("read"):
                claim["checks"].append("value")
            claim["_found"] = found
            fingerprint = digest(json.dumps(found, ensure_ascii=False, sort_keys=True, default=str)[:20000])
        elif "match" in claim:
            path = source["path"]
            text = ctx.file(path).read_text(encoding="utf-8") if local else ctx.text(source["repo"], path)
            anchor = find_anchor(path, text, claim["match"])
            claim["lines"] = list(anchor.lines)
            if anchor.symbol:
                claim["symbol"] = anchor.symbol
            claim["checks"].append("reference")
            ctx.names[id(claim)] = anchor.names
            fingerprint = anchor.fingerprint
        else:
            return None
    except NotFound as error:
        claim["failed"] = f"원본에서 찾지 못함: {str(error)[:120]}"
        return None
    except ImportError as error:
        claim["failed"] = f"읽는 데 필요한 도구가 없다: {error.name}"
        return None
    extra = {"runtime": "observed", "rerun": "recomputed"}.get(claim["basis"])
    if extra and "failed" not in claim:
        claim["checks"].append(extra)
    return fingerprint


def _freshness(key: str, claim: dict[str, Any], source: dict[str, Any] | None, fingerprint: str | None, lock: Lock) -> None:
    """받아들인 때의 지문과 견준다. 값은 바꾸지 않고 지금 원본의 값을 found 로 곁들인다."""
    before, reading = lock.get(key), claim.pop("read", False)
    found = claim.pop("_found", None)
    state: dict[str, Any]
    if reading:
        claim["value"] = before["value"] if before and "value" in before else found
        if "failed" in claim and claim["value"] is None:
            claim.pop("value")
            claim["unknown"] = "not_checked"
    if source and source.get("missing") and source["kind"] == "file":
        state = {"state": "unavailable", "why": "이 컴퓨터에 원본 파일이 없다"}
    elif "failed" in claim:
        state = {"state": "stale", "why": claim["failed"]}
        if found is not None:
            state["found"] = found
    elif reading and before and claim["value"] != found:
        claim["checks"].remove("value")
        state = {"state": "stale", "why": "원본의 값이 바뀌었다", "found": found}
    elif fingerprint is None or before is None:
        state = {"state": "untracked"}
    elif before["fp"] != fingerprint:
        state = {"state": "review_required", "why": "근거 글자는 그대로지만 그 뜻을 정하는 둘레의 코드가 바뀌었다"}
    else:
        state = {"state": "current"}
        if "reviewed" in before:
            claim["reviewed"] = before["reviewed"]
            claim["checks"].append("semantics")
    claim["freshness"] = state


def verify(doc: dict[str, Any], ctx: Context, lock: Lock) -> Lock:
    """모든 주장을 대조한다. 지금 판을 그대로 받아들일 때 쓸 잠금을 돌려준다."""
    sources = _resolve_sources(doc, ctx)
    now: Lock = {}
    for _, key, claim in all_claims(doc):
        source = sources.get(claim.get("source", ""))
        reading = claim.get("read", False)
        fingerprint = _check(claim, source, ctx)
        if fingerprint and "failed" not in claim:
            now[key] = {"fp": fingerprint, **({"value": claim["_found"]} if reading else {})}
        _freshness(key, claim, source, fingerprint, lock)
        if not claim["checks"]:
            del claim["checks"]
    return now


def _keys(node: Any) -> dict[str, Any]:
    """JSON 안의 모든 이름과 값. 같은 이름이 여럿이면 먼저 나온 것."""
    out: dict[str, Any] = {}
    for key, value in node.items() if isinstance(node, dict) else []:
        out.setdefault(str(key).replace("-", "_"), value)
        out = {**_keys(value), **out}
    return out


def unread_records(doc: dict[str, Any], ctx: Context) -> list[str]:
    """정의가 인자로 받는 설정이 실행 기록 파일에 있는데 그 실행의 사실로 옮기지 않은 것.

    "기록되지 않음" 은 근거 글자로 대조할 수 없어 잘못 적기 쉽다. 찾을 수 있는 것만이라도 알린다.
    """
    sources = {s["id"]: s for s in doc["sources"]}
    entities = {e["id"]: e for e in doc["entities"]}
    out = []
    for link in (r for r in doc["relations"] if r["type"] == "instance_of"):
        run, definition = entities.get(link["from"], {}), entities.get(link["to"], {})
        claims = [c for cs in [run.get("evidence", []), *run.get("facts", {}).values()] for c in cs]
        have = {c.get("pointer", "").rpartition(".")[2].replace("-", "_") for c in claims}
        for sid in sorted({c["source"] for c in claims if "source" in c}):
            source = sources.get(sid, {})
            if not source.get("path", "").endswith(".json") or source.get("missing"):
                continue
            text = ctx.file(source["path"]).read_text("utf-8") if source["kind"] == "file" else ctx.text(source["repo"], source["path"])
            recorded = _keys(json.loads(text))
            for facts in definition.get("facts", {}).values():
                name = facts[0].get("pointer", "").removeprefix("arg:--").replace("-", "_")
                if facts[0].get("pointer", "").startswith("arg:") and name in recorded and name not in have:
                    out.append(f"{run['id']}: 기록 파일에 {name} = {json.dumps(recorded[name])[:40]} 이 있는데 표현에 없다 ({source['path']})")
    return out


def read_lock(project: Project) -> tuple[Lock, str | None]:
    if not project.lock.is_file():
        return {}, None
    raw = json.loads(project.lock.read_text(encoding="utf-8"))
    return raw["claims"], raw.get("base")


def write_lock(project: Project, claims: Lock, base: str) -> None:
    """주장마다 한 줄. 커밋에서 무엇을 다시 받아들였는지 보이게 한다. base 는 받아들일 때의 부모 커밋이다."""
    rows = ",\n".join(f"  {json.dumps(k, ensure_ascii=False)}: {json.dumps(v, ensure_ascii=False)}" for k, v in sorted(claims.items()))
    project.lock.write_text(f'{{"base": "{base}", "claims": {{\n{rows}\n}}}}\n', encoding="utf-8")


def _content(doc: dict[str, Any]) -> str:
    """표현의 내용 지문. 커밋과 줄 번호, 낡음 표시는 내용이 아니다."""
    drop = {"lines", "freshness", "reviewed", "commit", "sha256", "missing", "symbol", "checks", "failed"}

    def clean(node: Any) -> Any:
        if isinstance(node, dict):
            return {k: clean(v) for k, v in node.items() if k not in drop}
        return [clean(v) for v in node] if isinstance(node, list) else node

    body = {k: clean(doc[k]) for k in ("project", "sources", "entities", "relations")}
    return sha256(json.dumps(body, ensure_ascii=False, sort_keys=True).encode())[:16]


@dataclass
class Built:
    doc: dict[str, Any]
    now: Lock
    ctx: Context


def build(project: Project, revision: str | None = None, lock: Lock | None = None, raw: dict[str, Any] | None = None) -> Built:
    """한 판을 만든다. lock 을 주지 않으면 선언 파일 옆의 잠금을 쓴다."""
    ctx = context(project, revision)
    raw = raw or manifest.load(_manifest_text(ctx, project.manifest))
    if raw["project"]["id"] != project.id:
        raise manifest.ManifestError(f"작업 공간의 {project.id} 와 선언 파일의 {raw['project']['id']} 가 다르다")
    for path in project.collectors:
        collector = load_collector(path)
        if hasattr(collector, "collect"):
            _merge(raw, collector.collect(ctx), path.name)
    declared = digest(json.dumps(raw, ensure_ascii=False, sort_keys=True, default=str))
    doc = manifest.expand(raw)
    now = verify(doc, ctx, read_lock(project)[0] if lock is None else lock)
    content = _content({"project": raw["project"], **doc})
    main = next(iter(ctx.trees.values()))
    mark = main.commit[:7] + ("+dirty" if main.dirty else "")
    coverage = raw["coverage"] if isinstance(raw["coverage"], dict) else {"covers": raw["coverage"]}
    snapshot = {
        "id": f"{project.id}@{mark}.{content[:8]}",
        "content": content,
        "declared": declared,
        "repos": [{"id": rid, "commit": t.commit, "dirty": t.dirty} for rid, t in ctx.trees.items()],
        "made_at": datetime.datetime.now(datetime.UTC).isoformat(timespec="seconds"),
        "coverage": {k: coverage[k] for k in ("covers", "not_covered") if k in coverage},
    }
    order = ["sources", "entities", "relations"]
    return Built({"format": "system-model/0.2", "project": raw["project"], "snapshot": snapshot, **{k: doc[k] for k in order}}, now, ctx)


def build_run(project: Project, path: Path) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """수집기의 read_run 으로 실행 기록 하나를 옮긴다. 정의와 따로 두고 다시 만들지 않는다."""
    ctx = Context(Project(project.id, project.manifest, project.store, project.repos, {**project.files, path.name: path}), context(project).trees)
    for collector_path in project.collectors:
        collector = load_collector(collector_path)
        if hasattr(collector, "read_run"):
            part = collector.read_run(ctx, path)
            doc = manifest.expand(part)
            verify(doc, ctx, {})
            for _, _, claim in all_claims(doc):
                claim.pop("freshness", None)
            return {"format": "system-run/0.2", "project": project.id, **doc}, part.get("items", [])
    raise manifest.ManifestError(f"{project.id}: 실행 기록을 읽는 수집기가 없다")
