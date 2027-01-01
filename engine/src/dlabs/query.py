"""조회 기능 여섯 개. 화면, MCP, 명령줄, HTTP 가 모두 이것만 부른다.

읽기만 한다. 모든 답에 어느 판인지, 잘렸는지, 모르는 것과 충돌과 낡은 것이 들어간다.
프로젝트 이름이나 프로젝트 전용 칸을 보고 갈라지는 코드는 두지 않는다.
"""

from __future__ import annotations

import collections
import json
from typing import Any, Literal

from .claims import entity_claims, freshness, status, strength
from .store import Snapshot, Store, StoreError
from .workspace import Workspace

Answer = dict[str, Any]
View = Literal["upstream", "downstream", "training", "impact"]
FUNCTIONS = ("system_overview", "find", "get_entity", "trace", "get_run", "compare")

# 보기마다 따라가는 관계. > 는 적힌 방향, < 는 거꾸로. 뒤의 낱말은 무엇을 통해 닿았는지다.
VIEWS: dict[str, list[tuple[str, str, str]]] = {
    "upstream": [
        ("consumes", ">", "data"),
        ("produces", "<", "data"),
        ("used", ">", "data"),
        ("generated", "<", "version"),
        ("derived_from", ">", "data"),
    ],
    "downstream": [
        ("consumes", "<", "data"),
        ("produces", ">", "data"),
        ("used", "<", "data"),
        ("generated", ">", "version"),
        ("derived_from", "<", "data"),
        ("loads", "<", "version"),
        ("uses", "<", "uses"),
    ],
    "training": [
        ("uses", ">", "uses"),
        ("loads", ">", "version"),
        ("generated", "<", "version"),
        ("used", ">", "data"),
        ("evaluates", "<", "version"),
        ("instance_of", ">", "version"),
    ],
    "impact": [
        ("produces", ">", "data"),
        ("consumes", "<", "data"),
        ("uses", "<", "uses"),
        ("loads", "<", "version"),
        ("derived_from", "<", "data"),
        ("generated", ">", "version"),
        ("evaluates", "<", "version"),
        ("instance_of", "<", "version"),
        ("contains", "<", "part_of"),
        ("precedes", ">", "order"),
    ],
}
_EDGE = ("role", "port", "when", "loop", "scope", "at")


def _pick(node: dict[str, Any], keys: tuple[str, ...]) -> dict[str, Any]:
    return {k: node[k] for k in keys if k in node}


def _is_default(claim: dict[str, Any]) -> bool:
    return "value" in claim and claim.get("pointer", "").startswith("arg:")


class Engine:
    def __init__(self, workspace: Workspace):
        self.workspace = workspace
        self._stores = {pid: Store(project) for pid, project in workspace.projects.items()}

    def store(self, project: str) -> Store:
        self.workspace.project(project)
        return self._stores[project]

    def projects(self) -> Answer:
        """작업 공간에 있는 프로젝트. 판을 아직 만들지 않았으면 이름 대신 id 를 준다."""
        rows = []
        for pid, store in self._stores.items():
            made = bool(store.ids())
            rows.append({"id": pid, "name": store.snapshot().doc["project"]["name"] if made else pid, "built": made})
        return {"projects": rows}

    # ── 여섯 기능 ──────────────────────────────────────────────────────────

    def system_overview(self, project: str, snapshot: str | None = None, depth: int = 2) -> Answer:
        """시스템이 무엇으로 이루어졌는가: 구조, 모델, 실행, 판 목록, 담지 않은 것, 모름과 충돌의 수."""
        s = self.store(project).snapshot(snapshot)

        def tree(eid: str, left: int) -> Answer:
            children = [r["to"] for r in s.out[eid] if r["type"] == "contains"]
            node = self._brief(s, eid)
            if children and left:
                node["children"] = [tree(c, left - 1) for c in children]
            elif children:
                node["more"] = len(children)
            return node

        tops = [
            i
            for i, e in s.entities.items()
            if e["type"] in ("component", "operation") and not any(r["type"] == "contains" for r in s.into[i])
        ]
        found = collections.Counter(x["status"] for x in self._issues(s))
        info = s.doc["snapshot"]
        return {
            **self._head(s),
            "name": s.doc["project"]["name"],
            "repos": info["repos"],
            "made_at": info["made_at"],
            "coverage": info["coverage"],
            "snapshots": self.store(project).ids(),
            "tree": [tree(i, depth) for i in tops],
            "links": [
                {"from": r["from"], "to": r["to"], **_pick(r, _EDGE)}
                for r in s.relations
                if r["type"] == "uses" and r["from"].startswith("component:")
            ],
            "models": [self._brief(s, i) for i in s.entities if i.startswith("model:")],
            "data": [self._brief(s, i) for i, e in s.entities.items() if e.get("kind") in ("dataset", "store")],
            "runs": [self._brief(s, i) for i, e in s.entities.items() if e["type"] == "run" and e.get("kind") != "step"],
            "issues": {k: found.get(k, 0) for k in ("conflict", "unknown", "review_required", "stale")},
        }

    def find(
        self,
        project: str,
        text: str | None = None,
        type: str | None = None,
        status_is: str | None = None,
        snapshot: str | None = None,
        limit: int = 20,
    ) -> Answer:
        """이름이나 사실에서 글자를 찾거나, 충돌(conflict), 모름(unknown), 낡음(stale, review_required)을 모은다."""
        s = self.store(project).snapshot(snapshot)
        hits: list[Answer]
        if status_is:
            hits = [x for x in self._issues(s) if x["status"] == status_is]
            if type:
                hits = [x for x in hits if x["id"].startswith(type + ":")]
        else:
            hits = []
            words = (text or "").lower().split()
            for eid, e in s.entities.items():
                if type and e["type"] != type:
                    continue
                facts = {k: [c.get("value") for c in v] for k, v in e.get("facts", {}).items()}
                summary = " ".join(str(c.get("value", "")) for c in e.get("summary", []))
                where = {"id": eid, "name": e["name"], "summary": summary, "facts": json.dumps(facts, ensure_ascii=False)}
                body = " ".join(where.values()).lower()
                if all(w in body for w in words):
                    hit = self._brief(s, eid)
                    if words:
                        hit["in"] = [k for k, v in where.items() if any(w in v.lower() for w in words)]
                        hit["facts"] = [k for k, v in facts.items() if any(w in f"{k} {v}".lower() for w in words)]
                    hits.append({k: v for k, v in hit.items() if v != []})
            hits.sort(key=lambda h: "name" not in h.get("in", ["name"]))
        return {**self._head(s), "total": len(hits), "truncated": len(hits) > limit, "hits": hits[:limit]}

    def get_entity(
        self,
        project: str,
        id: str,
        include: tuple[str, ...] = ("facts", "computation", "links"),
        evidence: bool = False,
        snapshot: str | None = None,
    ) -> Answer:
        """개체 하나: 사실, 포트와 식, 안쪽 단계와 순서, 연결. evidence 를 켜면 파일, 줄, 커밋이 붙는다."""
        s = self.store(project).snapshot(snapshot)
        e = self._entity(s, id)
        answer = {**self._head(s), **self._brief(s, id), **_pick(e, ("renamed_from", "ext"))}
        if "summary" in e:
            answer["summary"] = self._show(s, e["summary"], evidence)
        if "facts" in include and "facts" in e:
            answer["facts"] = {k: self._show(s, v, evidence) for k, v in e["facts"].items()}
        if "computation" in include and e["type"] in ("operation", "component"):
            answer["computation"] = self._computation(s, id, evidence)
        if "links" in include:
            answer["links"] = [
                {
                    "dir": way,
                    "type": r["type"],
                    **self._brief(s, r[end]),
                    **_pick(r, _EDGE),
                    "basis": r["evidence"]["basis"],
                    **({"evidence": self._where(s, r["evidence"])} if evidence else {}),
                }
                for way, end, rows in (("out", "to", s.out[id]), ("in", "from", s.into[id]))
                for r in rows
                if not (r["type"] == "contains" and way == "out" and "computation" in include)
            ]
            answer["closed"] = e.get("closed", [])
        if evidence:
            answer["evidence"] = [self._where(s, c) for c in e["evidence"]]
        if e["type"] == "run" and (settings := self._settings(s, id)):
            answer["settings"] = settings
        if found := self._issues(s, {id}):
            answer["issues"] = found
        return answer

    def _settings(self, s: Snapshot, run: str) -> Answer:
        """코드의 기본값과 이 실행의 값을 견준다. 실행에 없는 설정은 기본값을 썼다고 말하지 않는다."""
        recorded = s.entities[run].get("facts", {})
        answer: Answer = {"differs_from_default": {}, "not_declared_for_run": {}}
        for r in s.out[run]:
            if r["type"] != "instance_of" or r["to"] not in s.entities:
                continue
            for name, claims in s.entities[r["to"]].get("facts", {}).items():
                if not _is_default(claims[0]):
                    continue
                default = claims[0]["value"]
                if name not in recorded:
                    answer["not_declared_for_run"][name] = {"code_default": default}
                elif any("value" in c and c["value"] != default for c in recorded[name]):
                    answer["differs_from_default"][name] = {
                        "code_default": default,
                        "run": [c["value"] for c in recorded[name] if "value" in c],
                    }
        return {k: v for k, v in answer.items() if v}

    def trace(
        self, project: str, id: str, view: View, depth: int = 4, snapshot: str | None = None, limit: int = 60
    ) -> Answer:
        """관계를 따라간다. upstream 어디서 왔나, downstream 어디에 쓰이나, training 어떻게 학습했나, impact 바꾸면 어디에 닿나."""
        if view not in VIEWS:
            raise StoreError(f"view 는 {', '.join(VIEWS)} 중 하나다: {view}")
        s = self.store(project).snapshot(snapshot)
        self._entity(s, id)
        start = [id, *self._inside(s, id)] if view in ("training", "impact") else [id]
        seen: dict[str, int] = dict.fromkeys(start, 0)
        via: dict[str, set[str]] = collections.defaultdict(set)
        edges: list[Answer] = []
        waiting: dict[str, int] = {}
        front = list(start)
        for distance in range(1, depth + 1):
            following = []
            for current in front:
                for kind, way, through in VIEWS[view]:
                    for r in s.out[current] if way == ">" else s.into[current]:
                        other = r["to"] if way == ">" else r["from"]
                        if r["type"] != kind or self._skip(s, view, current, other, kind):
                            continue
                        reason = r["role"] if through == "uses" else through
                        edge = {"from": r["from"], "type": kind, "to": r["to"], "via": reason, **_pick(r, _EDGE)}
                        if edge not in edges:
                            edges.append(edge)
                        if seen.get(other) != 0:
                            via[other].add(reason)
                        if through == "order":  # 순서만으로 이어진 것은 거기서 멈춘다
                            waiting.setdefault(other, distance)
                        elif other not in seen:
                            seen[other] = distance
                            following.append(other)
            front = following
        seen = {**waiting, **seen}
        if view == "training":
            self._add_objectives(s, seen, edges, via)
        touched = {x for e in edges for x in (e["from"], e["to"])} | {id}
        nodes = [
            {**self._brief(s, i), "depth": n, **({"via": sorted(via[i])} if via[i] else {})}
            for i, n in sorted(seen.items(), key=lambda row: row[1])
            if i in touched
        ]
        found = self._issues(s, touched)
        if view == "training":
            found += self._untold_training(s, seen)
        answer = {
            **self._head(s),
            "view": view,
            "start": id,
            "nodes": nodes[:limit],
            "edges": edges[:limit],
            "truncated": len(edges) > limit or len(nodes) > limit,
            "deeper": bool(front),  # depth 에 걸려 더 따라가지 않은 것이 있다
            "issues": found,
            "not_covered": s.doc["snapshot"]["coverage"].get("not_covered", []),
        }
        if not edges:
            closed = set(s.entities[id].get("closed", []))
            need = {("out:" if way == ">" else "in:") + kind for kind, way, _ in VIEWS[view]}
            answer["nothing_found"] = "declared_complete" if closed & need else "not_declared"
        return answer

    def get_run(
        self,
        project: str,
        run_id: str,
        step: str | None = None,
        item: str | None = None,
        items: bool = False,
        offset: int = 0,
        limit: int = 50,
        snapshot: str | None = None,
    ) -> Answer:
        """실행 하나: 단계와 시간. step 과 items 로 그 단계의 항목 목록을, item 으로 항목 하나의 경로를 본다."""
        s = self.store(project).snapshot(snapshot)
        e = self._entity(s, run_id)
        answer = {**self._head(s), **self._brief(s, run_id), "definition": self._definition(s, run_id)}
        if item or items:
            rows = [r for r in self.store(project).items(run_id) if r["run"] == run_id or r["run"].startswith(run_id + "/")]
            labels = {r["item"]: r["label"] for r in rows if "label" in r}
            show = lambda r: _pick(r, ("in", "out", "rank", "values", "reason", "basis"))
            if item:
                path = [{"step": r["run"], "operation": self._operation(s, r["run"]), **show(r)} for r in rows if r["item"] == item]
                return {**answer, "item": item, "label": labels.get(item), "path": path}
            if not step:
                raise StoreError("items 를 보려면 step 을 함께 준다")
            hits = [r for r in rows if r["run"] == step]
            more = offset + limit
            return {
                **answer,
                "step": step,
                "operation": self._operation(s, step),
                "total": len(hits),
                "items": [{"item": r["item"], "label": labels.get(r["item"]), **show(r)} for r in hits[offset:more]],
                "next_offset": more if len(hits) > more else None,
            }
        if step:
            return {**answer, "step": self._step(s, step, full=True)}
        answer["facts"] = {k: self._show(s, v, False) for k, v in e.get("facts", {}).items()}
        for kind in ("used", "generated", "evaluates"):
            rows = [{**self._brief(s, r["to"]), **_pick(r, _EDGE)} for r in s.out[run_id] if r["type"] == kind]
            if rows:
                answer[kind] = rows
        steps = [r["to"] for r in s.out[run_id] if r["type"] == "contains"]
        answer["steps"] = [self._step(s, i) for i in steps]
        answer["has_items"] = any(r["run"].startswith(run_id) for r in self.store(project).items(run_id))
        if found := self._issues(s, {run_id, *steps}):
            answer["issues"] = found
        return answer

    def compare(self, project: str, before: str, after: str) -> Answer:
        """두 판의 정의를 견준다. 실행과 파일은 판에 따라 바뀌지 않으므로 넣지 않는다."""
        store = self.store(project)
        a, b = store.snapshot(before), store.snapshot(after)
        kinds = ("component", "operation", "data", "model")
        ids = lambda s: {i for i, e in s.entities.items() if e["type"] in kinds}
        renamed = {e["renamed_from"]: i for i, e in b.entities.items() if "renamed_from" in e and e["renamed_from"] in a.entities}
        changed = []
        pairs = [(i, renamed.get(i, i)) for i in sorted(ids(a)) if renamed.get(i, i) in b.entities]
        for old, new in pairs:
            changed += [{"id": new, **row} for row in _entity_changes(a.entities[old], b.entities[new])]
        rows = lambda s: {
            json.dumps([r["type"], renamed.get(r["from"], r["from"]), renamed.get(r["to"], r["to"]), _pick(r, _EDGE)], ensure_ascii=False)
            for r in s.relations
            if r["from"].partition(":")[0] in kinds
        }
        edge = lambda text: dict(zip(("type", "from", "to", "with"), json.loads(text)))
        return {
            "project": project,
            "from": a.id,
            "to": b.id,
            "added": [self._brief(b, i) for i in sorted(ids(b) - ids(a) - set(renamed.values()))],
            "removed": [self._brief(a, i) for i in sorted(ids(a) - ids(b) - set(renamed))],
            "renamed": [{"from": k, "to": v} for k, v in sorted(renamed.items())],
            "changed": changed,
            "relations_added": [edge(t) for t in sorted(rows(b) - rows(a))],
            "relations_removed": [edge(t) for t in sorted(rows(a) - rows(b))],
            # 거짓이면 더해진 것이 새로 생긴 것인지, 전에는 적지 않았던 것인지 이 답만으로는 모른다
            "same_declaration": a.doc["snapshot"].get("declared") == b.doc["snapshot"].get("declared", ""),
            "same_coverage": a.doc["snapshot"]["coverage"] == b.doc["snapshot"]["coverage"],
        }

    def call(self, function: str, arguments: dict[str, Any]) -> Answer:
        if function not in FUNCTIONS:
            raise StoreError(f"없는 기능: {function}. 있는 것: {', '.join(FUNCTIONS)}")
        return getattr(self, function)(**arguments)

    # ── 안쪽 ─────────────────────────────────────────────────────────────

    def _head(self, s: Snapshot) -> Answer:
        return {"project": s.project, "snapshot": s.id}

    def _entity(self, s: Snapshot, eid: str) -> dict[str, Any]:
        if eid not in s.entities:
            tail = eid.rpartition(":")[2].rpartition(".")[2].lower()
            near = [i for i in s.entities if tail and tail in i.lower()][:5]
            raise StoreError(f"없는 id: {eid}." + (f" 비슷한 것: {', '.join(near)}" if near else " find 로 찾는다"))
        return s.entities[eid]

    def _brief(self, s: Snapshot, eid: str) -> Answer:
        e = s.entities.get(eid)
        if e is None:
            return {"id": eid, "missing_in_snapshot": True}
        return {"id": eid, "kind": e.get("kind"), "name": e["name"]}

    def _where(self, s: Snapshot, claim: dict[str, Any]) -> Answer:
        source = s.sources.get(claim.get("source", ""), {})
        answer = {"basis": claim["basis"], **_pick(source, ("path", "url"))}
        if "commit" in source:
            answer |= {"repo": source["repo"], "commit": source["commit"][:7]}
        elif "sha256" in source:
            answer["sha256"] = source["sha256"][:12]
        return answer | _pick(claim, ("lines", "symbol", "match", "pointer", "from", "checks", "failed", "reviewed", "note"))

    def _show(self, s: Snapshot, claims: list[dict[str, Any]], evidence: bool) -> Answer:
        keep = ("value", "unknown", "scope", "note", "basis", "checks")
        state = status(claims)
        answer: Answer = {"status": state, "freshness": freshness(claims)}
        one = len(claims) == 1
        answer |= _pick(claims[0], keep) if one else {"claims": [_pick(c, keep) | {"strength": strength(c)} for c in claims]}
        if any(_is_default(c) for c in claims):
            answer["code_default"] = True
        detail = [c["freshness"] for c in claims if c.get("freshness", {}).get("state") in ("stale", "review_required")]
        if detail:
            answer["changed"] = [_pick(d, ("state", "why", "found")) for d in detail]
        if evidence or state == "conflict":
            answer["evidence"] = [self._where(s, c) for c in claims]
        return answer

    def _issues(self, s: Snapshot, ids: set[str] | None = None) -> list[Answer]:
        out: list[Answer] = []
        for eid, e in s.entities.items():
            if ids is not None and eid not in ids:
                continue
            fields: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
            for field, _, claim in entity_claims(e):
                fields[field].append(claim)
            for field, claims in fields.items():
                fact = field.removeprefix("facts.")
                if field != "evidence":
                    state = status(claims)
                    if state == "conflict":
                        out.append({"id": eid, "fact": fact, "status": state, "values": [c["value"] for c in claims if "value" in c]})
                    elif state == "unknown":
                        out.append({"id": eid, "fact": fact, "status": state, "reason": claims[0]["unknown"]})
                state = freshness(claims)
                if state in ("stale", "review_required"):
                    worst = next(c for c in claims if c.get("freshness", {}).get("state") == state)
                    out.append({"id": eid, "fact": fact, "status": state, "why": worst["freshness"]["why"]})
        for r in s.relations:
            if ids is not None and r["from"] not in ids:
                continue
            if "unknown" in r.get("at", {}):
                fact = {"id": r["from"], "fact": f"{r['type']} {r['to']} 의 판", "status": "unknown", "reason": r["at"]["unknown"]}
                out.append(fact)
            state = r["evidence"].get("freshness", {})
            if state.get("state") in ("stale", "review_required"):
                out.append({"id": r["from"], "fact": f"{r['type']} {r['to']}", "status": state["state"], "why": state["why"]})
        return out

    def _computation(self, s: Snapshot, eid: str, evidence: bool) -> Answer:
        e = s.entities[eid]
        children = [r["to"] for r in s.out[eid] if r["type"] == "contains"]
        node = self._brief(s, eid)
        if "ports" in e:
            node["ports"] = e["ports"]
        if "expr" in e:
            node["expr"] = self._show(s, e["expr"], evidence)
        if children and e["type"] == "component":
            node["steps"] = [self._brief(s, c) for c in children]
        elif children:
            node["steps"] = [self._computation(s, c, evidence) for c in children]
            node["order"] = [
                {"from": r["from"], "to": r["to"], **_pick(r, ("when", "loop"))}
                for c in children
                for r in s.out[c]
                if r["type"] == "precedes" and r["to"] in children
            ]
            # 순서가 적히지 않은 쌍을 병렬로 읽지 않게 한다
            node["order_is_complete"] = "out:precedes" in e.get("closed", [])
        return node

    def _inside(self, s: Snapshot, eid: str) -> list[str]:
        if eid.startswith("component:"):
            return []
        children = [r["to"] for r in s.out[eid] if r["type"] == "contains"]
        return [x for c in children for x in (c, *self._inside(s, c))]

    def _skip(self, s: Snapshot, view: str, current: str, other: str, kind: str) -> bool:
        if s.entities.get(other, {}).get("kind") == "step":
            return True
        if view == "training" and kind == "used":
            return not current.startswith("run:")
        return view == "impact" and kind == "contains" and other.startswith("component:")

    def _add_objectives(self, s: Snapshot, seen: dict[str, int], edges: list[Answer], via: dict[str, set[str]]) -> None:
        """학습 정의에 닿았으면 그 안의 목적함수와 최적화까지 보인다."""
        reached = [e["to"] for e in edges if e["type"] == "instance_of"]
        for definition in dict.fromkeys(reached):
            for r in s.out[definition]:
                if r["type"] == "contains" and s.entities[r["to"]].get("kind") in ("objective", "optimize"):
                    edges.append({"from": definition, "type": "contains", "to": r["to"], "via": "part_of"})
                    seen.setdefault(r["to"], seen[definition] + 1)
                    via[r["to"]].add("part_of")

    def _untold_training(self, s: Snapshot, seen: dict[str, int]) -> list[Answer]:
        """학습이 적혀 있지 않은 모델을 학습하지 않은 모델로 읽지 않게 한다."""
        return [
            {"id": i, "fact": "training", "status": "unknown", "reason": "not_checked"}
            for i in seen
            if i.startswith("model:")
            and "training" not in s.entities.get(i, {}).get("facts", {})
            and not any(r["type"] == "loads" for r in s.out[i])
        ]

    def _operation(self, s: Snapshot, run: str) -> str | None:
        return next((r["to"] for r in s.out[run] if r["type"] == "instance_of"), None)

    def _definition(self, s: Snapshot, run: str) -> Answer | None:
        relation = next((r for r in s.out[run] if r["type"] == "instance_of"), None)
        if relation is None:
            return None
        at = relation.get("at", {"unknown": "not_recorded"})
        commits = [r["commit"] for r in s.doc["snapshot"]["repos"]]
        same = any(c.startswith(at["commit"][:7]) for c in commits) if "commit" in at else None
        return {**self._brief(s, relation["to"]), "at": at, "same_as_snapshot": same}

    def _step(self, s: Snapshot, step: str, full: bool = False) -> Answer:
        e = self._entity(s, step)
        facts = e.get("facts", {})
        return {
            **self._brief(s, step),
            "operation": self._operation(s, step),
            "after": [r["from"] for r in s.into[step] if r["type"] == "precedes"],
            "facts": {k: self._show(s, v, False) if full else v[0].get("value") for k, v in facts.items()},
        }


def _entity_changes(a: dict[str, Any], b: dict[str, Any]) -> list[Answer]:
    plain = lambda claims: [_pick(c, ("value", "unknown", "scope")) for c in claims]
    rows = []
    for fact in sorted(set(a.get("facts", {})) | set(b.get("facts", {}))):
        x, y = (plain(e.get("facts", {}).get(fact, [])) for e in (a, b))
        if x != y:
            rows.append({"fact": fact, "before": x, "after": y})
    for key in ("kind", "name", "summary", "ports", "expr"):
        x, y = a.get(key), b.get(key)
        if key in ("summary", "expr"):
            x, y = (x and plain(x)), (y and plain(y))
        if x != y:
            rows.append({"fact": key, "before": x, "after": y})
    return rows
