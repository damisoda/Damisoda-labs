"""명령줄. 조회는 엔진의 여섯 기능을 그대로 부른다."""

from __future__ import annotations

import argparse
import datetime
import json
import sys
from pathlib import Path
from typing import Any

from . import workspace
from .build import build, build_run, context, read_lock, unread_records, write_lock
from .drift import drift
from .query import FUNCTIONS, Engine
from .server import make_server, parse_arguments
from .store import Store
from .validate import problems, run_problems


def _print(body: Any) -> None:
    print(json.dumps(body, ensure_ascii=False, indent=1))


def cmd_build(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    project = ws.project(a.project)
    built = build(project, a.rev)
    found = problems(built.doc)
    found["warnings"] += unread_records(built.doc, built.ctx)
    for level in ("errors", "warnings"):
        for line in found[level]:
            print(f"{'오류' if level == 'errors' else '주의'}: {line}", file=sys.stderr)
    if found["errors"]:
        return 1
    print(Store(project).save(built.doc) if not a.dry_run else built.doc["snapshot"]["id"])
    return 0


def cmd_check(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    """CI 나 커밋 전에 쓴다. 표현이 틀렸거나 다시 볼 것이 남았으면 1 로 끝난다."""
    built = build(ws.project(a.project), a.rev)
    found = problems(built.doc)
    from .claims import all_claims

    old = [(k, c["freshness"]) for _, k, c in all_claims(built.doc) if c["freshness"]["state"] in ("stale", "review_required")]
    for line in found["errors"]:
        print(f"오류: {line}")
    for key, state in old:
        print(f"{state['state']}: {key}: {state['why']}")
    print(f"오류 {len(found['errors'])}, 다시 볼 것 {len(old)}, 주의 {len(found['warnings'])}")
    return 1 if found["errors"] or old else 0


def cmd_drift(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    report = drift(ws.project(a.project), a.base, a.head)
    if a.json:
        _print(report)
        return 0
    c = report["counts"]
    print(f"{report['base']} → {report['head']}  바뀐 파일 {c['changed_files']} (모델이 아는 것 {c['changed_files_in_model']})")
    print(f"주장 {c['claims']} 중 낡음 {c['stale']}, 다시 볼 것 {c['review_required']}\n")
    for row in report["claims"]:
        line = f":{row['lines'][0]}" if "lines" in row else ""
        print(f"  [{row['state']}] {row['claim']}\n      {row['path']}{line}  {row['why']}\n      제안: {json.dumps(row['proposal'], ensure_ascii=False)}")
    for title, rows, show in (
        ("부르는 함수가 바뀐 개체", report["calls_changed_code"], lambda r: f"{r['id']} ({', '.join(r['through'])})"),
        ("관계로 닿는 개체", report["may_be_affected"], lambda r: f"{r['id']} ({r['via']}, {r['from']} 에서)"),
        ("바뀌기 전 정의의 실행 기록", report["records_of_old_definition"], str),
        ("모델에 없는 바뀐 코드", report["not_in_model"], lambda r: f"{r['path']} {r.get('symbol', '')} ({r['state']})"),
    ):
        if rows:
            print(f"\n{title}")
            for row in rows:
                print(f"  {show(row)}")
    return 0


def cmd_accept(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    """지금 원본과 맞는 주장만 받아들인다. 근거가 깨진 주장은 선언 파일을 고치기 전에는 받아들이지 않는다."""
    project = ws.project(a.project)
    lock, _ = read_lock(project)
    built = build(project, None, lock=lock)
    from .claims import all_claims

    claims = {k: c for _, k, c in all_claims(built.doc)}
    wanted = claims if a.all else {k: c for k, c in claims.items() if any(k == x or k.startswith(x + "|") for x in a.claims)}
    if not wanted:
        print("맞는 주장이 없다", file=sys.stderr)
        return 1
    refused = [k for k in wanted if "failed" in claims[k]]
    now = datetime.date.today().isoformat()
    kept = {k: v for k, v in lock.items() if k in claims}
    for key in wanted:
        if key in built.now:
            entry = dict(built.now[key])
            same = lock.get(key, {}).get("fp") == entry["fp"]
            if a.reviewed_by:
                entry["reviewed"] = {"by": a.reviewed_by, "at": now, **({"note": a.note} if a.note else {})}
            elif same and "reviewed" in lock[key]:
                entry["reviewed"] = lock[key]["reviewed"]
            kept[key] = entry
    write_lock(project, kept, next(iter(context(project).trees.values())).commit)
    for key in refused:
        print(f"받아들이지 않음: {key}: {claims[key]['failed']}")
    print(f"받아들임 {len([k for k in wanted if k in built.now])}, 거절 {len(refused)}")
    return 1 if refused else 0


def cmd_import_run(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    project = ws.project(a.project)
    fragment, items = build_run(project, Path(a.path).resolve())
    found = run_problems(fragment, items)
    for line in found[:20]:
        print(f"오류: {line}", file=sys.stderr)
    if found:
        return 1
    top = next(e["id"] for e in fragment["entities"] if e["kind"] != "step")
    Store(project).save_run(top, fragment, items)
    print(f"{top}  항목 줄 {len(items)}")
    return 0


def cmd_query(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    engine = Engine(ws)
    raw = dict(pair.split("=", 1) for pair in a.arguments)
    _print(engine.call(a.function, parse_arguments(engine, a.function, {"project": a.project, **raw})))
    return 0


def cmd_serve(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    server = make_server(Engine(ws), a.port)
    print(f"http://127.0.0.1:{server.server_port}/api/<기능>  읽기 전용")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


def cmd_mcp(ws: workspace.Workspace, a: argparse.Namespace) -> int:
    from .mcp_server import make_server as make_mcp

    make_mcp(Engine(ws)).run("stdio")
    return 0


def parser() -> argparse.ArgumentParser:
    top = argparse.ArgumentParser(prog="dlabs", description=__doc__)
    top.add_argument("--workspace", help="작업 공간 파일. 비우면 DLABS_WORKSPACE 나 ./dlabs.yaml")
    sub = top.add_subparsers(dest="command", required=True)

    def add(name: str, run: Any, text: str, project: bool = True) -> argparse.ArgumentParser:
        p = sub.add_parser(name, help=text, description=text)
        p.set_defaults(run=run)
        if project:
            p.add_argument("project")
        return p

    p = add("build", cmd_build, "선언 파일과 원본에서 한 판을 만든다")
    p.add_argument("--rev", help="커밋. 비우면 작업 폴더")
    p.add_argument("--dry-run", action="store_true", help="검사만 하고 저장하지 않는다")
    p = add("check", cmd_check, "표현의 꼴과 근거, 다시 볼 것이 남았는지 검사한다")
    p.add_argument("--rev")
    p = add("drift", cmd_drift, "코드 변경으로 다시 봐야 할 정보를 찾는다")
    p.add_argument("--base", help="견줄 커밋. 비우면 받아들인 잠금")
    p.add_argument("--head", help="비우면 작업 폴더")
    p.add_argument("--json", action="store_true")
    p = add("accept", cmd_accept, "지금 원본과 맞는 주장을 받아들인다")
    p.add_argument("claims", nargs="*", help="개체 id 나 주장의 이름")
    p.add_argument("--all", action="store_true")
    p.add_argument("--reviewed-by", help="뜻까지 검토했을 때만. 검토한 사람이나 에이전트")
    p.add_argument("--note")
    p = add("import-run", cmd_import_run, "실행 기록 하나를 넣는다")
    p.add_argument("path")
    p = add("query", cmd_query, "조회 기능을 부른다. 예: dlabs query faq-search trace id=operation:rank view=impact")
    p.add_argument("function", choices=FUNCTIONS)
    p.add_argument("arguments", nargs="*", metavar="이름=값")
    p = add("serve", cmd_serve, "화면용 HTTP 를 이 컴퓨터에 연다", project=False)
    p.add_argument("--port", type=int, default=8791)
    add("mcp", cmd_mcp, "읽기 전용 MCP 를 표준 입출력으로 연다", project=False)
    return top


def main(argv: list[str] | None = None) -> int:
    a = parser().parse_args(argv)
    try:
        return a.run(workspace.load(a.workspace), a)
    except (ValueError, LookupError, OSError) as error:
        print(f"dlabs: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
