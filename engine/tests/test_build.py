"""원본에서 읽기, 근거 대조, 검사."""

import copy

import pytest

from dlabs.build import build, unread_records
from dlabs.claims import status
from dlabs.sources import NotFound, find_anchor, read_pointer
from dlabs.validate import problems

CODE = '''
LIMIT = 5

def one(a, k=3):
    """설명"""
    b = a + 1  # 주석
    return b * LIMIT

class Box:
    SIZE = 4
'''


def test_pointers_read_values():
    assert read_pointer("a.py", CODE, "const:LIMIT") == 5
    assert read_pointer("a.py", CODE, "default:one.k") == 3
    assert read_pointer("a.json", '{"a.b": {"c": [1, 2]}}', "a.b.c.1") == 2
    assert read_pointer("a.jsonl", '{"x": 1}\n{"x": 2}\n', "#rows") == 2
    with pytest.raises(NotFound):
        read_pointer("a.py", CODE, "const:GONE")


def test_fingerprint_ignores_comments_and_position_but_not_code():
    base = find_anchor("a.py", CODE, "return b * LIMIT").fingerprint
    same = "\n\n" + CODE.replace("# 주석", "# 다른 주석").replace('"""설명"""', '"""고친 설명"""')
    assert find_anchor("a.py", same, "return b * LIMIT").fingerprint == base
    assert find_anchor("a.py", CODE.replace("a + 1", "a + 2"), "return b * LIMIT").fingerprint != base


def test_example_builds_clean_and_repeats(lab):
    first, second = build(lab.project).doc, build(lab.project).doc
    assert problems(first) == {"errors": [], "warnings": []}
    assert first["snapshot"]["id"] == second["snapshot"]["id"]


def test_content_id_ignores_commits_without_change(lab):
    before = build(lab.project).doc["snapshot"]
    lab.edit("faq/search.py", '    """벡터가 가까운 글을 top_k 개 고른다."""\n', '    """벡터가 가까운 글을 top_k 개 고른다."""\n    # 덧붙인 주석\n')
    lab.commit("주석")
    after = build(lab.project).doc["snapshot"]
    assert before["content"] == after["content"] and before["id"] != after["id"]


def entity(doc, eid):
    return next(e for e in doc["entities"] if e["id"] == eid)


def test_status_is_computed_from_claims(lab):
    doc = build(lab.project).doc
    facts = entity(doc, "operation:retrieve")["facts"]
    assert status(facts["top_k"]) == "conflict"
    assert status(entity(doc, "operation:decide")["facts"]["threshold"]) == "verified"
    assert status(entity(doc, "operation:decide")["facts"]["threshold_reason"]) == "unknown"
    # 글자가 있다는 것과 값이 같다는 것은 다른 확인이다
    assert entity(doc, "operation:train.negatives")["facts"]["negative"][0]["checks"] == ["reference"]


def relation(doc, kind, start):
    return next(r for r in doc["relations"] if r["type"] == kind and r["from"] == start)


def breaks():
    """뜻이 틀린 표현들. 꼴은 모두 맞다."""

    def put(kind, start, **change):
        return lambda d: relation(d, kind, start).update(change)

    def loop(d):
        del next(r for r in d["relations"] if "loop" in r)["loop"]

    def port(d):
        entity(d, "operation:retrieve")["ports"][0]["dir"] = "out"

    def missing(d):
        entity(d, "operation:rank.score")["expr"][0]["value"] = "s = sigmoid(x @ W9)"

    return {
        "없는 개체": (put("uses", "operation:retrieve", to="model:gone"), "없는 개체"),
        "이을 수 없는 관계": (put("loads", "model:scorer", to="data:articles"), "이을 수 없는"),
        "모델을 호출로 적음": (put("uses", "operation:retrieve", role="call"), "role"),
        "표시 없는 순환": (loop, "loop 표시가 없다"),
        "포트 방향": (port, "방향이 다르다"),
        "학습이 평가함": (put("evaluates", "run:eval-dev", **{"from": "run:train-seed0"}), "평가가 아닌"),
        "다른 모델을 학습함": (put("loads", "model:scorer", **{"from": "model:encoder"}), "학습한 모델과"),
        "식의 이름": (missing, "포트에 없다"),
        "겹친 id": (lambda d: d["entities"].append(copy.deepcopy(d["entities"][0])), "id 가 겹친다"),
    }


@pytest.mark.parametrize("name", breaks())
def test_wrong_models_are_caught(lab, name):
    doc = build(lab.project).doc
    change, expected = breaks()[name]
    change(doc)
    found = problems(doc)
    assert any(expected in line for line in found["errors"] + found["warnings"]), found


def test_wrong_value_and_missing_text_are_reported(lab):
    lab.edit("system-model/manifest.yaml", "{value: sigmoid, at: 'model :: return 1.0 / (1.0 + math.exp(-z))'}", "{value: 7, at: config @ encoder.dim}")
    lab.edit("system-model/manifest.yaml", "at: 'train :: return rng.sample('", "at: 'train :: 없는 글자'")
    warnings = problems(build(lab.project, lock={}).doc)["warnings"]
    assert any("원본의 값은 64" in w for w in warnings) and any("없는 글자" in w for w in warnings)


def test_fingerprint_does_not_depend_on_the_python_version():
    """ast.dump 은 3.13 부터 빈 칸을 적지 않는다. 같은 코드의 지문이 컴퓨터마다 달라지면 안 된다."""
    assert find_anchor("a.py", CODE, "return b * LIMIT").fingerprint == "f0be95e020c8"


def test_settings_left_in_the_record_are_pointed_out(lab):
    """기록에 있는 값을 "기록되지 않음" 으로 적은 경우."""
    lab.edit("system-model/manifest.yaml", "lr: {read: 'record[training_record] @ args.lr'}", "lr: {unknown: not_recorded}")
    built = build(lab.project)
    assert [line for line in unread_records(built.doc, built.ctx) if "lr = 0.5" in line]


def test_paths_cannot_leave_the_repository(lab):
    lab.edit("system-model/manifest.yaml", "config: repo:config.json", "config: repo:../dlabs.yaml")
    doc = build(lab.project).doc
    assert next(s for s in doc["sources"] if s["id"] == "config")["missing"]
