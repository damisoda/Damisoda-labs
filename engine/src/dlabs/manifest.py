"""선언 파일(YAML) 읽기. 사람이나 코딩 에이전트가 쓰는 짧은 꼴을 공통 표현의 꼴로 편다.

근거 한 줄의 꼴
    train :: listwise_loss(          그 파일에 이 글자가 있다
    train @ arg:--lr                 그 위치의 값을 읽는다
    doc[declaration] :: 글자         근거의 종류를 바꾼다
    ai  /  ai: 이유                  확인하지 않은 해석

주장의 꼴
    lr: {read: "train @ arg:--lr"}                 값을 손으로 적지 않고 원본에서 읽는다
    unit: {value: 정답 논문, at: "train :: ..."}   사람이 적은 값과 그 근거
    labeled_by: {unknown: not_recorded}            모르는 까닭
"""

from __future__ import annotations

import re
from typing import Any

import yaml

FORMAT = "system-manifest/0.2"
_EVIDENCE = re.compile(r"^(?P<source>[a-z0-9][a-z0-9-]*)(?:\[(?P<basis>[a-z_]+)\])?(?:\s+(?P<mark>::|@)\s+(?P<rest>.+))?$", re.DOTALL)
_PORT = re.compile(
    r"^(?P<dir>in|param|state|const|out)\s+(?P<name>[^\s:]+)(?:\s*:\s*(?P<dtype>[A-Za-z0-9_]+)?(?:\[(?P<shape>[^\]]*)\])?)?"
    r"(?:\s+\((?P<role>[a-z]+)\))?(?:\s+<-\s+(?P<tensor>\S+))?$"
)
_SUFFIX_BASIS = {".md": "declaration", ".json": "config", ".yaml": "config", ".yml": "config", ".toml": "config"}
_FILE_BASIS = {".pt": "artifact", ".pth": "artifact", ".safetensors": "artifact"}


class ManifestError(ValueError):
    pass


def expand_source(sid: str, raw: str | dict[str, Any]) -> dict[str, Any]:
    if isinstance(raw, str):
        where, _, path = raw.partition(":")
        raw = {"file": path} if where == "file" else {"repo": where, "path": path}
    path = raw.get("path") or raw.get("file") or ""
    suffix = "." + path.rsplit(".", 1)[-1]
    if "file" in raw:
        kind, basis = "file", _FILE_BASIS.get(suffix, "artifact")
    elif "url" in raw:
        kind, basis = "url", "declaration"
    else:
        kind, basis = "repo_file", _SUFFIX_BASIS.get(suffix, "code")
    out = {"id": sid, "kind": kind, "basis": raw.get("basis", basis)}
    if path:
        out["path"] = path
    for key in ("repo", "url", "private"):
        if key in raw:
            out[key] = raw[key]
    return out


def expand_evidence(raw: str | dict[str, Any], sources: dict[str, dict[str, Any]], where: str) -> dict[str, Any]:
    if isinstance(raw, dict):
        out = dict(raw)
        if "at" in out:
            out = {**expand_evidence(out.pop("at"), sources, where), **out}
        if "basis" not in out:
            if out.get("source") not in sources:
                raise ManifestError(f"{where}: 근거에 출처나 basis 가 없다")
            out["basis"] = sources[out["source"]]["basis"]
        return out
    if raw == "ai" or raw.startswith("ai: "):
        return {"basis": "ai_inference", **({"note": raw[4:]} if len(raw) > 2 else {})}
    found = _EVIDENCE.match(raw)
    if not found or found["source"] not in sources:
        raise ManifestError(f"{where}: 근거를 읽을 수 없거나 없는 출처다: {raw!r}")
    out = {"basis": found["basis"] or sources[found["source"]]["basis"], "source": found["source"]}
    if found["mark"]:
        out["match" if found["mark"] == "::" else "pointer"] = found["rest"]
    return out


def expand_claims(raw: Any, sources: dict[str, dict[str, Any]], where: str) -> list[dict[str, Any]]:
    out = []
    for item in raw if isinstance(raw, list) else [raw]:
        if not isinstance(item, dict):
            raise ManifestError(f"{where}: 값만 적을 수 없다. 근거(at)나 read 를 함께 적는다: {item!r}")
        item = dict(item)
        if "read" in item:
            if "value" in item:
                raise ManifestError(f"{where}: read 와 value 를 함께 적을 수 없다")
            claim = expand_evidence(item.pop("read"), sources, where)
            if "pointer" not in claim:
                raise ManifestError(f"{where}: read 에는 값의 위치(@)가 있어야 한다")
            out.append({"read": True, **claim, **item})
            continue
        head = {k: item.pop(k) for k in ("value", "unknown", "scope") if k in item}
        if "at" not in item and "basis" not in item and "unknown" in head:
            item["basis"] = "declaration"
        out.append({**head, **expand_evidence(item, sources, where)})
    return out


def expand_port(raw: str | dict[str, Any], where: str) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    found = _PORT.match(raw.strip())
    if not found:
        raise ManifestError(f"{where}: 포트를 읽을 수 없다: {raw!r}")
    port: dict[str, Any] = {"name": found["name"], "dir": found["dir"]}
    if found["dtype"]:
        port["dtype"] = found["dtype"]
    if found["shape"] is not None:
        sizes = [s.strip() for s in found["shape"].split(",") if s.strip()]
        port["shape"] = [int(s) if s.isdigit() else s for s in sizes]
    for key in ("role", "tensor"):
        if found[key]:
            port[key] = found[key]
    return port


def expand(raw: dict[str, Any]) -> dict[str, Any]:
    """선언을 공통 표현의 꼴로 편다. 대조와 계산은 하지 않는다."""
    sources = {sid: expand_source(sid, value) for sid, value in (raw.get("sources") or {}).items()}
    entities = []
    for eid, body in (raw.get("entities") or {}).items():
        body = dict(body)
        entity: dict[str, Any] = {"id": eid, "type": eid.partition(":")[0]}
        for key in ("kind", "name", "renamed_from", "closed", "ext"):
            if key in body:
                entity[key] = body.pop(key)
        if "at" not in body:
            raise ManifestError(f"{eid}: 근거(at)가 없다")
        at = body.pop("at")
        entity["evidence"] = [expand_evidence(x, sources, eid) for x in (at if isinstance(at, list) else [at])]
        for key in ("summary", "expr"):
            if key in body:
                entity[key] = expand_claims(body.pop(key), sources, f"{eid}.{key}")
        if "ports" in body:
            entity["ports"] = [expand_port(p, eid) for p in body.pop("ports")]
        if "facts" in body:
            entity["facts"] = {k: expand_claims(v, sources, f"{eid}.{k}") for k, v in body.pop("facts").items()}
        if body:
            raise ManifestError(f"{eid}: 모르는 칸 {sorted(body)}")
        entities.append(entity)
    relations = []
    for row in raw.get("relations") or []:
        kind, start, end, evidence, *extra = row
        where = f"{kind} {start} {end}"
        relation = {"type": kind, "from": start, "to": end, **(extra[0] if extra else {})}
        relation["evidence"] = expand_evidence(evidence, sources, where)
        relations.append(relation)
    return {"sources": list(sources.values()), "entities": entities, "relations": relations}


def load(text: str) -> dict[str, Any]:
    raw = yaml.safe_load(text)
    if not isinstance(raw, dict) or raw.get("format") != FORMAT:
        raise ManifestError(f"format 은 {FORMAT} 이어야 한다")
    for key in ("project", "coverage"):
        if key not in raw:
            raise ManifestError(f"{key} 가 없다")
    return raw
