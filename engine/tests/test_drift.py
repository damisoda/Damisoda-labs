"""코드가 바뀐 뒤의 낡음 판정. 어떤 경우에도 값을 대신 고치지 않는다."""

import pytest

from dlabs.build import build
from dlabs.cli import main
from dlabs.drift import drift


def states(report):
    return {c["claim"].split("|scope")[0]: c["state"] for c in report["claims"]}


@pytest.fixture
def accepted(lab):
    lab.accept()
    lab.commit("받아들임")
    return lab


def test_nothing_to_review_when_nothing_changed(accepted):
    assert drift(accepted.project)["claims"] == []


@pytest.mark.parametrize(
    "old, new",
    [
        ("DEV_EVERY = 4  # 네 번째 질문마다 dev", "DEV_EVERY = 4"),
        ("def bce(s, y):", "\n\n\ndef bce(s, y):"),
        ("from faq.search import rank\n", "from faq.search import rank\n\nUNRELATED = 1\n"),
    ],
)
def test_harmless_edits_raise_nothing(accepted, old, new):
    accepted.edit("faq/train.py", old, new)
    assert drift(accepted.project)["claims"] == []


def test_changed_default_is_stale_and_old_value_stays(accepted):
    accepted.edit("faq/train.py", '"--lr", type=float, default=0.5', '"--lr", type=float, default=0.1')
    report = drift(accepted.project)
    row = next(c for c in report["claims"] if c["claim"] == "operation:train|facts.lr|0")
    assert (row["state"], row["value"], row["proposal"]) == ("stale", 0.5, {"action": "accept_value", "value": 0.1, "verified": "value"})
    # 기록된 실행의 값은 코드 기본값과 상관없다
    doc = build(accepted.project).doc
    run = next(e for e in doc["entities"] if e["id"] == "run:train-seed0")["facts"]["lr"][0]
    assert run["value"] == 0.5 and run["freshness"]["state"] == "current"
    assert "run:train-seed0" in report["records_of_old_definition"]


def test_changed_body_asks_for_review(accepted):
    accepted.edit("faq/train.py", "if a[\"id\"] != answer", "if a[\"id\"] != answer and a[\"title\"]")
    found = states(drift(accepted.project))
    assert found["operation:train.negatives|facts.negative|0"] == "review_required"
    assert "operation:train|facts.lr|0" not in found


def test_rewritten_line_proposes_the_nearest_one(accepted):
    accepted.edit("faq/train.py", "return rng.sample([a for a in articles", "return rng.choices([a for a in articles")
    row = next(c for c in drift(accepted.project)["claims"] if c["claim"] == "operation:train.negatives|facts.negative|0")
    assert row["state"] == "stale" and row["proposal"]["action"] == "rewrite" and "rng.choices" in row["proposal"]["match"]


def test_new_code_outside_the_model_is_listed(accepted):
    accepted.edit("faq/model.py", "def load():", "def rerank(rows):\n    return rows\n\n\ndef load():")
    assert {"path": "faq/model.py", "symbol": "rerank", "state": "added"}.items() <= drift(accepted.project)["not_in_model"][0].items()


def test_changed_callee_is_reported_apart_from_stale(accepted):
    """근거가 있는 함수는 그대로인데 그 함수가 부르는 함수의 뜻이 바뀐 경우."""
    accepted.edit("faq/model.py", "text = \"\".join(text.split())", "text = text.lower()")
    report = drift(accepted.project)
    by_call = {r["id"]: r["through"] for r in report["calls_changed_code"]}
    assert by_call["model:encoder"] == ["ngrams"] and "model:encoder" not in {e["id"] for e in report["entities"]}


def test_impact_reaches_what_uses_the_changed_part(accepted):
    accepted.edit("faq/model.py", "share(article[\"title\"])", "2 * share(article[\"title\"])")
    report = drift(accepted.project)
    assert "operation:rank.features" in {e["id"] for e in report["entities"]}
    assert {"operation:rank", "operation:train"} <= {e["id"] for e in report["may_be_affected"]}


def test_accept_takes_checked_claims_only(accepted, capsys):
    cli = lambda *a: main(["--workspace", str(accepted.config), *a])
    accepted.edit("faq/train.py", '"--lr", type=float, default=0.5', '"--lr", type=float, default=0.1')
    accepted.edit("faq/train.py", "return rng.sample([a for a in articles", "return rng.choices([a for a in articles")
    assert cli("check", "faq-search") == 1
    assert cli("accept", "faq-search", "--all") == 1  # 근거 글자가 사라진 주장은 받아들이지 않는다
    assert "operation:train.negatives|facts.negative|0" in capsys.readouterr().out
    accepted.edit("system-model/manifest.yaml", "at: 'train :: return rng.sample('", "at: 'train :: return rng.choices('")
    accepted.edit("system-model/manifest.yaml", "'train :: rng.sample([a for a in articles'", "'train :: rng.choices([a for a in articles'")
    assert cli("accept", "faq-search", "--all", "--reviewed-by", "검토자") == 0
    assert cli("check", "faq-search") == 0
    fact = next(e for e in build(accepted.project).doc["entities"] if e["id"] == "operation:train.negatives")["facts"]["negative"][0]
    assert "semantics" in fact["checks"] and fact["reviewed"]["by"] == "검토자"


def test_a_past_commit_can_be_the_base(lab):
    base = lab.git("rev-parse", "HEAD")
    lab.edit("config.json", '"top_k": 5', '"top_k": 8')
    head = lab.commit("top_k")
    report = drift(lab.project, base, head)
    assert states(report)["operation:retrieve|facts.top_k|0"] == "stale"
