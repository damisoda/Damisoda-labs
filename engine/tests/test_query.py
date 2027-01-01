"""조회 기능, HTTP, MCP 가 같은 답을 주는가."""

import asyncio
import json
import sys
import threading
import urllib.error
import urllib.request

import pytest

from dlabs.query import FUNCTIONS
from dlabs.server import make_server
from dlabs.store import StoreError

P = "faq-search"


@pytest.fixture
def ready(lab):
    lab.accept()
    lab.save()
    lab.import_run()
    return lab


def ids(answer):
    return {n["id"] for n in answer["nodes"]}


def test_overview_counts_what_is_unknown(ready):
    o = ready.engine().system_overview(P)
    assert o["issues"]["conflict"] == 1 and o["issues"]["unknown"] > 0 and o["coverage"]["not_covered"]
    assert "run:forgot-password" in {r["id"] for r in o["runs"]}


def test_training_view_answers_how_the_model_was_trained(ready):
    assert {
        "artifact:model.json", "run:train-seed0", "run:eval-dev", "data:questions", "operation:train", "operation:train.loss",
    } <= ids(ready.engine().trace(P, "model:scorer", "training"))


def test_impact_follows_data_past_an_order_link(ready):
    answer = ready.engine().trace(P, "operation:retrieve", "impact", depth=8)
    via = {n["id"]: n.get("via") for n in answer["nodes"]}
    assert "data:answers" in via and "data" in via["operation:rank"] and not answer["deeper"]
    assert ready.engine().trace(P, "operation:retrieve", "impact", depth=1)["deeper"]


def test_missing_links_are_not_reported_as_absent(ready):
    assert ready.engine().trace(P, "component:cli", "training")["nothing_found"] == "not_declared"


def test_order_is_complete_only_where_declared(ready):
    e = ready.engine()
    assert e.get_entity(P, "operation:search")["computation"]["order_is_complete"]
    assert not e.get_entity(P, "operation:train")["computation"]["order_is_complete"]


def test_one_item_can_be_followed(ready):
    path = ready.engine().get_run(P, "run:forgot-password", item="a5")["path"]
    assert [(p["operation"], p["in"], p["out"]) for p in path] == [
        ("operation:retrieve", False, True), ("operation:rank", True, True), ("operation:decide", True, False),
    ]


def test_compare_shows_changed_facts_only(ready):
    ready.commit("받아들임")
    before = ready.save()
    ready.edit("config.json", '"top_k": 5', '"top_k": 8')
    ready.commit("top_k")
    ready.accept()
    after = ready.save()
    answer = ready.engine().compare(P, before, after)
    assert [(c["id"], c["fact"]) for c in answer["changed"]] == [("operation:retrieve", "top_k")]
    assert not answer["added"] and not answer["removed"] and not answer["relations_added"]


def test_wrong_id_suggests_near_ones(ready):
    with pytest.raises(StoreError, match="operation:rank.score"):
        ready.engine().get_entity(P, "operation:score")


CALLS = [
    ("system_overview", {}),
    ("find", {"text": "교차"}),
    ("get_entity", {"id": "operation:rank.score", "evidence": True}),
    ("trace", {"id": "operation:retrieve", "view": "impact"}),
    ("get_run", {"run_id": "run:forgot-password"}),
]


def test_http_gives_the_same_answers(ready):
    engine = ready.engine()
    server = make_server(engine, 0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}/api/"
    try:
        for name, arguments in CALLS:
            query = "&".join(f"{k}={urllib.request.quote(str(v))}" for k, v in {"project": P, **arguments}.items())
            with urllib.request.urlopen(f"{base}{name}?{query}") as response:
                assert json.load(response) == json.loads(json.dumps(engine.call(name, {"project": P, **arguments})))
        with urllib.request.urlopen(base + "projects") as response:
            assert json.load(response)["projects"] == [{"id": P, "name": "도움말 검색 (지어낸 예시)", "built": True}]
        for url, headers, code in ((base + "nope", {}, 404), (base + "find", {}, 400), (base + "projects", {"Host": "evil.test"}, 403)):
            with pytest.raises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(urllib.request.Request(url, headers=headers))
            assert error.value.code == code
        with pytest.raises(urllib.error.HTTPError) as error:
            urllib.request.urlopen(base + "find", data=b"{}")
        assert error.value.code == 501
    finally:
        server.shutdown()
        server.server_close()


def test_mcp_over_stdio_gives_the_same_answers(ready):
    """SDK 의 클라이언트로 진짜 서버 프로세스를 띄워 부른다."""
    pytest.importorskip("mcp")
    from mcp.client.session import ClientSession
    from mcp.client.stdio import StdioServerParameters, stdio_client

    engine = ready.engine()
    command = StdioServerParameters(command=sys.executable, args=["-m", "dlabs.cli", "--workspace", str(ready.config), "mcp"])

    async def run():
        async with stdio_client(command) as (read, write), ClientSession(read, write) as session:
            await session.initialize()
            tools = (await session.list_tools()).tools
            assert [t.name for t in tools] == list(FUNCTIONS)
            assert all(t.annotations.read_only_hint for t in tools)
            for name, arguments in CALLS:
                result = await session.call_tool(name, {"project": P, **arguments})
                assert not result.is_error
                expected = engine.call(name, {"project": P, **arguments})
                assert result.structured_content == json.loads(json.dumps(expected))
            bad = await session.call_tool("get_entity", {"project": P, "id": "operation:score"})
            assert bad.is_error and "operation:rank.score" in bad.content[0].text

    asyncio.run(run())


def test_a_code_default_is_not_shown_as_the_value_a_run_used(lab):
    lab.edit("system-model/manifest.yaml", "      epochs: {read: 'record[training_record] @ args.epochs'}\n", "")
    lab.edit("system-model/manifest.yaml", "lr: {read: 'record[training_record] @ args.lr'}", "lr: {value: 0.7, at: 'record[training_record] @ args'}")
    lab.save()
    definition = lab.engine().get_entity(P, "operation:train")["facts"]
    run = lab.engine().get_entity(P, "run:train-seed0")
    assert definition["lr"]["code_default"] and "code_default" not in run["facts"]["lr"]
    assert run["settings"]["differs_from_default"]["lr"]["run"] == [0.7]
    assert list(run["settings"]["not_declared_for_run"]) == ["epochs"]
