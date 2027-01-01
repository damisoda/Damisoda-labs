"""표현 검사: 꼴(스키마), 참조, 뜻. 프로젝트 이름을 보지 않는다."""

from __future__ import annotations

import collections
import functools
import json
import re
from importlib import resources
from typing import Any

from jsonschema import Draft202012Validator

from .claims import all_claims, relation_key


@functools.cache
def schema(name: str = "system-model") -> dict[str, Any]:
    return json.loads(resources.files("dlabs").joinpath(f"schema/{name}.schema.json").read_text(encoding="utf-8"))


def _cycle(edges: list[tuple[str, str]]) -> list[str] | None:
    graph = collections.defaultdict(list)
    for a, b in edges:
        graph[a].append(b)
    done: set[str] = set()

    def visit(node: str, path: list[str]) -> list[str] | None:
        if node in path:
            return path[path.index(node) :] + [node]
        if node in done:
            return None
        for other in graph[node]:
            if found := visit(other, [*path, node]):
                return found
        done.add(node)
        return None

    for start in list(graph):
        if found := visit(start, []):
            return found
    return None


def _shape_problems(entity: dict[str, Any]) -> list[str]:
    """식에 나온 이름이 모두 포트에 있는가."""
    ports = {p["name"] for p in entity.get("ports", [])}
    text = " ".join(str(c.get("value", "")) for c in entity.get("expr", []))
    left = {m for m in re.findall(r"\b([A-Za-z_]\w*)\s*=(?!=)", text)}
    used = set(re.findall(r"(?<![\w.'])([A-Za-z_]\w*)\b(?!\s*\()", text))
    sizes = {str(n) for p in entity.get("ports", []) for n in p.get("shape", [])}
    known = ports | left | sizes | {"mean", "max", "min", "sum", "where"}
    # mean_i, z_u 처럼 아래첨자를 단 이름은 앞부분으로 본다
    missing = sorted(n for n in used - known if n.partition("_")[0] not in known and (len(n) > 1 or n.isupper()))
    return [f"식의 이름이 포트에 없다: {', '.join(missing)}"] if ports and missing else []


def problems(doc: dict[str, Any]) -> dict[str, list[str]]:
    """errors 는 표현이 틀린 것, warnings 는 사람이 볼 만한 것."""
    errors = [
        f"{'/'.join(map(str, e.absolute_path))}: {e.message[:200]}" for e in Draft202012Validator(schema()).iter_errors(doc)
    ]
    if errors:
        return {"errors": errors, "warnings": []}
    warnings: list[str] = []
    count = collections.Counter(e["id"] for e in doc["entities"])
    errors += [f"id 가 겹친다: {i}" for i, n in count.items() if n > 1]
    entities = {e["id"]: e for e in doc["entities"]}
    sources = {s["id"] for s in doc["sources"]}
    kind = lambda i: entities[i].get("kind") if i in entities else None
    for entity in doc["entities"]:
        if entity["id"].partition(":")[0] != entity["type"]:
            errors.append(f"id 와 유형이 다르다: {entity['id']} {entity['type']}")
    endpoints = schema()["x-endpoints"]
    relations = doc["relations"]
    errors += [f"관계가 겹친다: {k}" for k, n in collections.Counter(map(relation_key, relations)).items() if n > 1]
    for r in relations:
        name = relation_key(r)
        missing = [i for i in (r["from"], r["to"]) if i not in entities]
        errors += [f"없는 개체를 잇는다: {name} ({i})" for i in missing]
        pair = f"{r['from'].partition(':')[0]}>{r['to'].partition(':')[0]}"
        if pair not in endpoints[r["type"]]:
            errors.append(f"이을 수 없는 관계: {name}")
        if missing:
            continue
        if r["from"] == r["to"] and r["type"] != "precedes":
            errors.append(f"자기 자신을 잇는다: {name}")
        if "port" in r and r["type"] in ("consumes", "produces"):
            side = {"consumes": ("in", "state"), "produces": ("out", "state")}[r["type"]]
            if not any(p["name"] == r["port"] and p["dir"] in side for p in entities[r["from"]].get("ports", [])):
                errors.append(f"포트가 없거나 방향이 다르다: {name}")
        if r["type"] == "evaluates" and kind(r["from"]) != "evaluation":
            errors.append(f"평가가 아닌 실행이 무엇을 평가한다: {name}")
        if r["type"] == "generated" and kind(r["to"]) in ("checkpoint", "adapter") and kind(r["from"]) not in ("training", "build"):
            errors.append(f"학습이 아닌 실행이 체크포인트를 만들었다: {name}")
        if r["type"] == "uses" and (r["role"] == "model") != r["to"].startswith("model:"):
            errors.append(f"uses 의 role 과 대상이 맞지 않는다: {name}")
    of = lambda t: [r for r in relations if r["type"] == t]
    if found := _cycle([(r["from"], r["to"]) for r in of("contains")]):
        errors.append(f"담는 관계가 돈다: {' > '.join(found)}")
    if found := _cycle([(r["from"], r["to"]) for r in of("precedes") if "loop" not in r]):
        errors.append(f"순서가 도는데 loop 표시가 없다: {' > '.join(found)}")
    # 학습과 추론이 같은 모델을 가리키는가
    loads = collections.defaultdict(set)
    for r in of("loads"):
        loads[r["to"]].add(r["from"])
    inside = collections.defaultdict(list)
    for r in of("contains"):
        inside[r["from"]].append(r["to"])
    definition = {r["from"]: r["to"] for r in of("instance_of")}
    uses = collections.defaultdict(set)
    for r in of("uses"):
        if r["role"] == "model":
            uses[r["from"]].add(r["to"])

    def models(op: str) -> set[str]:
        return uses[op].union(*(models(i) for i in inside[op]))

    for r in of("generated"):
        if kind(r["from"]) == "training" and loads[r["to"]] and r["from"] in definition:
            trained = models(definition[r["from"]])
            if trained and not trained & loads[r["to"]]:
                errors.append(f"학습한 모델과 파일을 읽는 모델이 다르다: {r['from']} {sorted(trained)} {sorted(loads[r['to']])}")
    for entity in doc["entities"]:
        for port in entity.get("ports", []):
            target = port.get("tensor", "").partition("#")[0]
            if target and target not in entities:
                errors.append(f"포트가 없는 파일을 가리킨다: {entity['id']} {port['name']}")
        warnings += [f"{entity['id']}: {p}" for p in _shape_problems(entity)]
        if entity.get("kind") == "objective":
            roles = {p.get("role") for p in entity.get("ports", [])}
            if not {"prediction", "target"} <= roles:
                warnings.append(f"{entity['id']}: 예측과 정답이 어느 포트인지 적지 않았다")
    for where, _, claim in all_claims(doc):
        if claim.get("source") and claim["source"] not in sources:
            errors.append(f"없는 출처: {where} {claim['source']}")
        if "failed" in claim:
            warnings.append(f"근거가 원본과 맞지 않는다: {where}: {claim['failed']}")
        elif claim.get("source") and "match" not in claim and "pointer" not in claim:
            warnings.append(f"파일만 가리키고 자리를 적지 않았다: {where}")
    return {"errors": errors, "warnings": warnings}


def run_problems(fragment: dict[str, Any], items: list[dict[str, Any]]) -> list[str]:
    """실행 조각의 꼴 검사. 정의는 다른 판에 있으므로 참조는 이 조각 안의 것만 본다."""
    definitions = schema()
    errors = []
    for part, rule in (("entities", "entity"), ("relations", "relation"), ("sources", "source")):
        checker = Draft202012Validator({"$defs": definitions["$defs"], "$ref": f"#/$defs/{rule}"})
        errors += [f"{part}[{i}]: {e.message[:200]}" for i, x in enumerate(fragment[part]) for e in checker.iter_errors(x)]
    row = Draft202012Validator(schema("item-row"))
    errors += [f"items[{i}]: {e.message[:200]}" for i, x in enumerate(items) for e in row.iter_errors(x)]
    if any(not e["id"].startswith("run:") for e in fragment["entities"]):
        errors.append("실행 조각에는 run 개체만 담는다")
    return errors
