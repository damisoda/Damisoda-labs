"""만든 표현을 두는 곳. 판은 덮어쓰지 않고 쌓고, 실행 기록은 한 번 넣으면 고치지 않는다."""

from __future__ import annotations

import collections
import json
from pathlib import Path
from typing import Any

from .workspace import Project


class StoreError(ValueError):
    pass


class Snapshot:
    """조회하기 좋게 이어 둔 한 판. 실행 기록 조각을 함께 얹는다."""

    def __init__(self, doc: dict[str, Any], runs: list[dict[str, Any]] = ()):  # type: ignore[assignment]
        self.doc = doc
        self.id: str = doc["snapshot"]["id"]
        self.project: str = doc["project"]["id"]
        self.entities: dict[str, dict[str, Any]] = {e["id"]: e for e in doc["entities"]}
        self.relations: list[dict[str, Any]] = list(doc["relations"])
        self.sources: dict[str, dict[str, Any]] = {s["id"]: s for s in doc["sources"]}
        for run in runs:
            # 조각마다 출처의 이름이 겹칠 수 있어 조각의 이름을 앞에 단다
            prefix = run["id"] + "/"
            self.sources |= {prefix + s["id"]: s for s in run["sources"]}
            self.entities |= {e["id"]: _rename(e, prefix) for e in run["entities"]}
            self.relations += [_rename(r, prefix) for r in run["relations"]]
        self.out: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
        self.into: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
        for relation in self.relations:
            self.out[relation["from"]].append(relation)
            self.into[relation["to"]].append(relation)


def _rename(node: Any, prefix: str) -> Any:
    if isinstance(node, dict):
        return {k: prefix + v if k == "source" and isinstance(v, str) else _rename(v, prefix) for k, v in node.items()}
    return [_rename(v, prefix) for v in node] if isinstance(node, list) else node


class Store:
    def __init__(self, project: Project):
        self.project = project
        self.root = project.store
        self._cache: dict[str, Snapshot] = {}

    @property
    def _index(self) -> Path:
        return self.root / "snapshots.json"

    def ids(self) -> list[str]:
        """오래된 것부터."""
        return json.loads(self._index.read_text(encoding="utf-8")) if self._index.is_file() else []

    def _file(self, sid: str) -> Path:
        return self.root / "snapshots" / (sid.partition("@")[2] + ".json")

    def save(self, doc: dict[str, Any]) -> str:
        sid, ids = doc["snapshot"]["id"], self.ids()
        if ids and ids[-1] != sid:
            doc["snapshot"]["previous"] = ids[-1]
        self._file(sid).parent.mkdir(parents=True, exist_ok=True)
        self._file(sid).write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
        self._index.write_text(json.dumps([*(i for i in ids if i != sid), sid], indent=1), encoding="utf-8")
        return sid

    def resolve(self, ref: str | None) -> str:
        ids = self.ids()
        if not ids:
            raise StoreError(f"{self.project.id}: 만든 판이 없다. dlabs build {self.project.id} 를 먼저 돌린다")
        if ref is None:
            return ids[-1]
        found = [i for i in ids if i == ref or i.partition("@")[2].startswith(ref.partition("@")[2] or ref)]
        if ref in ids:
            return ref
        if len(found) != 1:
            raise StoreError(f"{'여러 판에 맞는다' if found else '없는 판이다'}: {ref}. 있는 것: {', '.join(ids)}")
        return found[0]

    def snapshot(self, ref: str | None = None) -> Snapshot:
        sid = self.resolve(ref)
        file = self._file(sid)
        runs = sorted((self.root / "runs").glob("*.json"))
        key = f"{sid} {file.stat().st_mtime_ns} {len(runs)}"
        if key not in self._cache:
            fragments = [{**json.loads(p.read_text(encoding="utf-8")), "id": p.stem} for p in runs]
            self._cache = {key: Snapshot(json.loads(file.read_text(encoding="utf-8")), fragments)}
        return self._cache[key]

    def _run_file(self, run_id: str) -> Path:
        return self.root / "runs" / (run_id.removeprefix("run:").partition("/")[0] + ".json")

    def save_run(self, run_id: str, fragment: dict[str, Any], items: list[dict[str, Any]]) -> Path:
        file = self._run_file(run_id)
        body = json.dumps(fragment, ensure_ascii=False, indent=1)
        if file.is_file() and file.read_text(encoding="utf-8") != body:
            raise StoreError(f"이미 있는 실행 기록이다. 지난 실행은 고치지 않는다: {run_id}")
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(body, encoding="utf-8")
        rows = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in items)
        file.with_suffix(".items.jsonl").write_text(rows, encoding="utf-8")
        return file

    def items(self, run_id: str) -> list[dict[str, Any]]:
        file = self._run_file(run_id).with_suffix(".items.jsonl")
        return [json.loads(line) for line in file.read_text(encoding="utf-8").splitlines()] if file.is_file() else []
