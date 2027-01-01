"""이 예시가 남긴 실행 기록 을 공통 표현으로 옮긴다. 프로젝트마다 형식이 다른 것은 여기에서만 다룬다."""
import json


def read_run(ctx, path):
    d = json.loads(path.read_text(encoding="utf-8"))
    rid = "run:" + path.stem
    sources = {"run": {"file": path.name, "basis": "runtime"}}
    entities = {rid: {"kind": "inference", "name": d["question"], "at": "run @ question", "facts": {"input": {"read": "run @ question"}}}}
    relations = [["instance_of", rid, "operation:search", "run @ question", {"at": {"unknown": "not_recorded"}}]]
    items, came, before = [], None, None
    for i, step in enumerate(d["steps"]):
        sid, at = f"{rid}/{step['node']}", f"run @ steps.{i}"
        entities[sid] = {"kind": "step", "name": step["node"], "at": f"{at}.node", "facts": {"ms": {"read": f"{at}.ms"}}}
        relations += [["contains", rid, sid, f"{at}.node"], ["instance_of", sid, "operation:" + step["node"], f"{at}.node"]]
        if before:
            relations.append(["precedes", before, sid, f"{at}.node"])
        left = {r["id"] for r in step["out"]}
        rows = [(r, True) for r in step["out"]] + [(r, False) for r in came or [] if r["id"] not in left]
        for n, (r, stays) in enumerate(rows, 1):
            items.append({"run": sid, "item_type": "article", "item": r["id"], "in": came is not None, "out": stays,
                          "values": {"score": r["score"]}, "basis": "runtime", **({"rank": n} if stays else {})})
        came, before = step["out"], sid
    return {"sources": sources, "entities": entities, "relations": relations, "items": items}
