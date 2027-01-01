"""주장의 상태. 저장하지 않고 주장에서 매번 계산한다."""

from __future__ import annotations

from collections.abc import Iterable, Iterator
from typing import Any

Claim = dict[str, Any]

# 약한 것부터. 여러 주장이 같은 값을 말하면 가장 약한 쪽을 그 값의 상태로 삼는다.
STRENGTH = ["inferred", "unchecked", "declared", "calculated", "located", "verified"]
FRESHNESS = ["current", "untracked", "unavailable", "review_required", "stale"]


def scopes_overlap(a: Claim, b: Claim) -> bool:
    """두 주장이 같은 조건에서 함께 참이어야 하는가."""
    x, y = a.get("scope", {}), b.get("scope", {})
    return all(x[key] == y[key] for key in x.keys() & y.keys())


def in_conflict(claims: list[Claim]) -> bool:
    known = [c for c in claims if "value" in c]
    return any(
        a["value"] != b["value"] and scopes_overlap(a, b) for i, a in enumerate(known) for b in known[i + 1 :]
    )


def strength(claim: Claim) -> str:
    checks, basis = claim.get("checks", []), claim["basis"]
    if basis == "ai_inference":
        return "inferred"
    if "value" in checks:
        return "verified"
    if basis == "declaration":
        return "declared"
    if "reference" in checks:
        return "located"
    return "calculated" if basis in ("calculated", "rerun") else "unchecked"


def status(claims: list[Claim]) -> str:
    """conflict, unknown, 또는 STRENGTH 의 하나."""
    if in_conflict(claims):
        return "conflict"
    known = [c for c in claims if "value" in c]
    return min(map(strength, known), key=STRENGTH.index) if known else "unknown"


def freshness(claims: Iterable[Claim]) -> str:
    states = [c["freshness"]["state"] for c in claims if "freshness" in c]
    return max(states, key=FRESHNESS.index, default="untracked")


def entity_claims(entity: dict[str, Any]) -> Iterator[tuple[str, int, Claim]]:
    """개체에 달린 모든 주장과 근거. (칸, 몇 번째, 주장)"""
    for name in ("evidence", "summary", "expr"):
        for i, claim in enumerate(entity.get(name, [])):
            yield name, i, claim
    for fact, claims in entity.get("facts", {}).items():
        for i, claim in enumerate(claims):
            yield f"facts.{fact}", i, claim


def relation_key(relation: dict[str, Any]) -> str:
    extra = [str(relation[k]) for k in ("role", "port", "when", "loop") if k in relation]
    return " ".join([relation["type"], relation["from"], relation["to"], *extra])


def all_claims(doc: dict[str, Any]) -> Iterator[tuple[str, str, Claim]]:
    """(개체 id 나 관계, 주장의 이름, 주장). 이름은 선언 파일이 그대로면 판이 바뀌어도 같다."""
    for entity in doc["entities"]:
        for field, i, claim in entity_claims(entity):
            scope = ",".join(f"{k}={v}" for k, v in sorted(claim.get("scope", {}).items()))
            yield entity["id"], f"{entity['id']}|{field}|{i}" + (f"|{scope}" if scope else ""), claim
    for relation in doc["relations"]:
        yield relation_key(relation), relation_key(relation), relation["evidence"]
