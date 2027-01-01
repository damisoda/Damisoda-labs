"""화면용 HTTP. 이 컴퓨터에서만, 읽기만. MCP 와 같은 기능과 같은 답을 준다."""

from __future__ import annotations

import inspect
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qsl, urlsplit

from .query import FUNCTIONS, Engine

ERRORS = (ValueError, KeyError, TypeError)


def parse_arguments(engine: Engine, function: str, raw: dict[str, str]) -> dict[str, Any]:
    """글자로 온 인자를 함수가 받는 꼴로 바꾼다. 목록은 쉼표로 나눈다."""
    parameters = inspect.signature(getattr(engine, function)).parameters
    out: dict[str, Any] = {}
    for name, value in raw.items():
        if name not in parameters:
            raise ValueError(f"{function} 에 없는 인자: {name}. 있는 것: {', '.join(parameters)}")
        default = parameters[name].default
        if isinstance(default, bool):
            out[name] = value.lower() in ("1", "true", "yes")
        elif isinstance(default, int):
            out[name] = int(value)
        elif isinstance(default, tuple):
            out[name] = tuple(v for v in value.split(",") if v)
        else:
            out[name] = value
    return out


def make_server(engine: Engine, port: int) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
            if host not in ("127.0.0.1", "localhost"):  # 다른 사이트가 이름을 바꿔 읽어 가지 못하게 한다
                return self._send(403, {"error": "이 컴퓨터에서만 쓸 수 있다"})
            url = urlsplit(self.path)
            name = url.path.removeprefix("/api/")
            if url.path == "/api/projects":
                return self._send(200, engine.projects())
            if name not in FUNCTIONS:
                return self._send(404, {"error": f"없는 기능: {url.path}", "functions": list(FUNCTIONS)})
            try:
                arguments = parse_arguments(engine, name, dict(parse_qsl(url.query)))
                self._send(200, engine.call(name, arguments))
            except ERRORS as error:
                self._send(400, {"error": str(error)})

        def _send(self, code: int, body: dict[str, Any]) -> None:
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args: Any) -> None:
            pass

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)
