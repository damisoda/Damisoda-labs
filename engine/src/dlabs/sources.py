"""원본 읽기: 저장소의 한 판(커밋이나 작업 폴더)과 저장소 밖 파일.

값을 읽는 위치(pointer)와 글자를 품은 범위(anchor)를 여기서만 푼다.
"""

from __future__ import annotations

import ast
import functools
import hashlib
import json
import re
import subprocess
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml


class NotFound(Exception):
    """가리킨 위치가 원본에 없다."""


def git(repo: Path, *args: str) -> str:
    return subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, check=True, text=True, encoding="utf-8"
    ).stdout


@dataclass(frozen=True)
class Tree:
    """저장소의 한 판. revision 이 없으면 작업 폴더를 그대로 읽는다."""

    repo: Path
    revision: str | None = None

    @functools.cached_property
    def commit(self) -> str:
        return git(self.repo, "rev-parse", (self.revision or "HEAD") + "^{commit}").strip()

    @functools.cached_property
    def dirty(self) -> bool:
        return self.revision is None and bool(git(self.repo, "status", "--porcelain", "--", ".").strip())

    def read(self, path: str) -> str:
        if self.revision is None:
            target = (self.repo / path).resolve()
            if not target.is_relative_to(self.repo.resolve()):
                raise NotFound(f"저장소 밖의 경로: {path}")
            if not target.is_file():
                raise NotFound(path)
            return target.read_text(encoding="utf-8")
        try:
            return git(self.repo, "show", f"{self.commit}:./{path}")
        except subprocess.CalledProcessError as error:
            raise NotFound(path) from error


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def digest(*parts: str) -> str:
    return sha256("\0".join(parts).encode())[:12]


# ── 값의 위치 ────────────────────────────────────────────────────────────


def _walk(doc: Any, pointer: str) -> Any:
    """점으로 이은 위치. 이름에 점이 든 키(fc1.weight)는 긴 이름부터 맞춰 본다."""
    if pointer == "":
        return doc
    if isinstance(doc, list):
        head, _, rest = pointer.partition(".")
        try:
            return _walk(doc[int(head)], rest)
        except (ValueError, IndexError) as error:
            raise NotFound(pointer) from error
    if isinstance(doc, dict):
        for key in sorted(doc, key=lambda k: len(str(k)), reverse=True):
            if pointer == str(key):
                return doc[key]
            if pointer.startswith(f"{key}."):
                return _walk(doc[key], pointer[len(str(key)) + 1 :])
    if pointer == "shape" and hasattr(doc, "shape"):
        return list(doc.shape)
    raise NotFound(pointer)


def _literal(node: ast.expr) -> Any:
    try:
        value = ast.literal_eval(node)
        return list(value) if isinstance(value, tuple) else value
    except ValueError:
        return ast.unparse(node)


def _python(text: str, pointer: str) -> Any:
    kind, _, name = pointer.partition(":")
    tree = ast.parse(text)
    if kind == "arg":
        for node in ast.walk(tree):
            if not (isinstance(node, ast.Call) and getattr(node.func, "attr", "") == "add_argument"):
                continue
            if any(isinstance(a, ast.Constant) and a.value == name for a in node.args):
                for keyword in node.keywords:
                    if keyword.arg == "default":
                        return _literal(keyword.value)
    if kind == "const":
        body: list[ast.stmt] = tree.body
        rest = name
        while rest:
            head, _, rest = rest.partition(".")
            for node in body:
                targets = node.targets if isinstance(node, ast.Assign) else [getattr(node, "target", None)]
                value = getattr(node, "value", None)
                if value is not None and any(getattr(t, "id", None) == head for t in targets):
                    literal = _literal(value)
                    return _walk(literal, rest) if rest else literal
                if isinstance(node, ast.ClassDef | ast.FunctionDef) and node.name == head and rest:
                    body = node.body
                    break
            else:
                break
    if kind == "default":
        function, _, parameter = name.rpartition(".")
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef) and node.name == function.split(".")[-1]:
                a = node.args
                positional = [*a.posonlyargs, *a.args]
                pairs = [*zip(positional[len(positional) - len(a.defaults) :], a.defaults)]
                pairs += [(k, d) for k, d in zip(a.kwonlyargs, a.kw_defaults) if d is not None]
                for argument, default in pairs:
                    if argument.arg == parameter:
                        return _literal(default)
    raise NotFound(pointer)


def read_pointer(path: str, text: str, pointer: str) -> Any:
    """글 파일에서 값을 읽는다."""
    if pointer.startswith("re:"):
        found = re.search(pointer[3:], text, re.MULTILINE)
        if not found or not found.groups():
            raise NotFound(pointer)
        try:
            return json.loads(found[1])
        except ValueError:
            return found[1]
    suffix = Path(path).suffix
    if suffix == ".py":
        return _python(text, pointer)
    if suffix == ".jsonl":
        rows = [line for line in text.splitlines() if line.strip()]
        if pointer == "#rows":
            return len(rows)
        head, _, rest = pointer.partition(".")
        return _walk(json.loads(rows[int(head)]), rest)
    if suffix == ".json":
        return _walk(json.loads(text), pointer)
    if suffix in (".yaml", ".yml"):
        return _walk(yaml.safe_load(text), pointer)
    if suffix == ".toml":
        return _walk(tomllib.loads(text), pointer)
    raise NotFound(f"{suffix} 파일에서는 re: 만 쓸 수 있다: {pointer}")


@functools.lru_cache(maxsize=8)
def _binary(path: str, _stamp: int) -> Any:
    if path.endswith(".safetensors"):
        with open(path, "rb") as file:
            header = json.loads(file.read(int.from_bytes(file.read(8), "little")))
        return header
    import torch  # 체크포인트를 읽을 때만 필요하다

    return torch.load(path, map_location="cpu", weights_only=True)


def read_file_pointer(path: Path, pointer: str) -> Any:
    """저장소 밖 파일에서 값을 읽는다. 텐서는 내용 대신 모양만 돌려준다."""
    if path.suffix in (".pt", ".pth", ".safetensors"):
        value = _walk(_binary(str(path), path.stat().st_mtime_ns), pointer)
        return list(value.shape) if hasattr(value, "shape") else value
    return read_pointer(path.name, path.read_text(encoding="utf-8"), pointer)


# ── 글자를 품은 범위 ───────────────────────────────────────────────────────


@dataclass(frozen=True)
class Anchor:
    """근거 글자의 자리. fingerprint 는 그 글자의 뜻에 영향을 주는 코드의 지문이다."""

    lines: tuple[int, int]
    symbol: str | None
    fingerprint: str
    names: frozenset[str] = frozenset()  # 그 코드가 부르거나 읽는 이름


_FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


def _strip_docstrings(node: ast.AST) -> ast.AST:
    for child in ast.walk(node):
        body = getattr(child, "body", None)
        if isinstance(body, list) and body and isinstance(child, (*_FUNCTIONS, ast.ClassDef, ast.Module)):
            first = body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                child.body = body[1:] or [ast.Pass()]
    return node


def _dump(node: Any) -> str:
    """ast.dump 대신 쓴다. 그쪽은 Python 판마다 글이 달라 다른 컴퓨터에서 모두 바뀐 것으로 보인다."""
    if isinstance(node, ast.AST):
        skip = ("ctx", "kind", "type_comment", "type_params")
        fields = [(k, v) for k, v in ast.iter_fields(node) if k not in skip and v is not None and v != []]
        return f"{type(node).__name__}({','.join(f'{k}={_dump(v)}' for k, v in fields)})"
    if isinstance(node, list):
        return f"[{','.join(map(_dump, node))}]"
    return repr(node)


def _names(node: ast.AST, context: type) -> set[str]:
    found = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Name) and isinstance(child.ctx, context):
            found.add(child.id)
        if isinstance(child, ast.Attribute) and isinstance(child.ctx, context):
            found.add(ast.unparse(child))
    return found


def _stores(node: ast.stmt) -> set[str]:
    return _names(node, ast.Store) | {a.asname or a.name for c in ast.walk(node) if isinstance(c, ast.Import | ast.ImportFrom) for a in c.names}


def _leaves(body: list[ast.stmt]) -> list[ast.stmt]:
    """복합문을 풀어 낸 문장들. if 와 for 의 머리도 하나의 문장으로 친다."""
    out: list[ast.stmt] = []
    for node in body:
        out.append(node)
        for field in ("body", "orelse", "finalbody"):
            if not isinstance(node, (*_FUNCTIONS, ast.ClassDef)):
                out += _leaves(getattr(node, field, []) or [])
        for handler in getattr(node, "handlers", []):
            out += _leaves(handler.body)
    return out


def _head(node: ast.stmt) -> str:
    """복합문은 머리만, 나머지는 문장 전체."""
    if isinstance(node, ast.If | ast.While):
        return _dump(node.test)
    if isinstance(node, ast.For | ast.AsyncFor):
        return _dump(node.target) + _dump(node.iter)
    if isinstance(node, ast.With | ast.AsyncWith):
        return "".join(_dump(i) for i in node.items)
    if isinstance(node, ast.Try):
        return "try"
    return _dump(node)


def _slice(function: ast.AST, first: int, last: int) -> str:
    """근거 문장과, 그 문장이 읽는 이름에 값을 넣는 같은 함수 안의 문장들.

    긴 함수에서 상관없는 줄이 바뀔 때마다 다시 보라고 하지 않으려고 쓴다.
    """
    leaves = _leaves(function.body)
    near = [n for n in leaves if n.lineno <= last and (n.end_lineno or n.lineno) >= first]
    core = [n for n in near if not any(n is not m and n.lineno <= m.lineno and n.end_lineno >= m.end_lineno for m in near)]
    parents = [n for n in near if n not in core]
    wanted = set().union(*(_names(n, ast.Load) for n in core), set())
    kept = {id(n): n for n in core}
    for _ in range(3):
        for node in leaves:
            simple = not hasattr(node, "body")
            if id(node) not in kept and simple and _stores(node) & wanted:
                kept[id(node)] = node
                wanted |= _names(node, ast.Load)
    ordered = sorted([*kept.values()], key=lambda n: (n.lineno, n.col_offset))
    arguments = _dump(function.args) if hasattr(function, "args") else ""
    return arguments + "|".join([*(_head(n) for n in parents), *(_head(n) if n in core else _dump(n) for n in ordered)])


@functools.lru_cache(maxsize=256)
def _parse(text: str) -> ast.Module | None:
    try:
        return ast.parse(text)
    except SyntaxError:
        return None


def python_symbols(text: str) -> dict[str, tuple[int, int, str]]:
    """함수와 클래스의 이름, 줄, 지문. 클래스의 지문에는 메서드의 안쪽을 넣지 않는다."""
    tree = _parse(text)
    if tree is None:
        return {}
    out: dict[str, tuple[int, int, str]] = {}

    def visit(body: list[ast.stmt], prefix: str) -> None:
        for node in body:
            if isinstance(node, (*_FUNCTIONS, ast.ClassDef)):
                name = prefix + node.name
                start = min([node.lineno, *(d.lineno for d in node.decorator_list)])
                out[name] = (start, node.end_lineno or node.lineno, digest(_outline(node)))
                if isinstance(node, ast.ClassDef):
                    visit(node.body, name + ".")
            elif isinstance(node, ast.Assign | ast.AnnAssign) and not prefix:
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                for target in targets:
                    if isinstance(target, ast.Name):
                        out[target.id] = (node.lineno, node.end_lineno or node.lineno, digest(_dump(node)))

    visit(tree.body, "")
    return out


def _used_names(dumped: str) -> frozenset[str]:
    """_dump 한 글에서 이름과 속성의 끝 낱말."""
    return frozenset(re.findall(r"(?:id|attr)='(\w+)'", dumped))


def python_calls(text: str) -> dict[str, frozenset[str]]:
    """함수마다 그 안에 나오는 이름. 어느 함수가 어느 함수를 부를 수 있는지 어림하는 데 쓴다."""
    tree = _parse(text)
    out: dict[str, frozenset[str]] = {}
    for node in tree.body if tree else []:
        inside = [(f"{node.name}.{m.name}", m) for m in node.body if isinstance(m, _FUNCTIONS)] if isinstance(node, ast.ClassDef) else []
        for name, function in inside or ([(node.name, node)] if isinstance(node, _FUNCTIONS) else []):
            out[name] = _used_names(_dump(function))
    return out


def _outline(node: ast.AST) -> str:
    clean = _strip_docstrings(ast.parse(ast.unparse(node)).body[0])
    if isinstance(clean, ast.ClassDef):
        members = [f"{m.name}{_dump(m.args)}" if isinstance(m, _FUNCTIONS) else _dump(m) for m in clean.body]
        return "|".join([clean.name, *(_dump(b) for b in clean.bases), *members])
    return _dump(clean)


LONG_FUNCTION = 40


def _python_anchor(text: str, first: int, last: int, raw: str) -> Anchor | None:
    tree = _parse(text)
    if tree is None:
        return None
    best: tuple[str, ast.AST] | None = None

    def visit(body: list[ast.stmt], prefix: str) -> None:
        nonlocal best
        for node in body:
            if isinstance(node, (*_FUNCTIONS, ast.ClassDef)):
                start = min([node.lineno, *(d.lineno for d in node.decorator_list)])
                if start <= first and (node.end_lineno or 0) >= last:
                    best = (prefix + node.name, node)
                    visit(node.body, prefix + node.name + ".")

    visit(tree.body, "")
    code = [n for n in ast.walk(tree) if isinstance(n, ast.stmt) and n.lineno <= last and (n.end_lineno or 0) >= first]
    code = [n for n in code if not (isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant))]
    prose = not any(not hasattr(n, "body") or n.lineno == first for n in code)
    extra = " ".join(raw.split()) if prose else ""
    if best is None:
        inner = [n for n in tree.body if n.lineno <= last and (n.end_lineno or 0) >= first]
        name = next((t.id for n in inner if isinstance(n, ast.Assign) for t in n.targets if isinstance(t, ast.Name)), None)
        dumped = "|".join(_dump(n) for n in inner if not (prose and isinstance(n, ast.Expr)))
        return Anchor((first, last), name, digest(dumped, extra))
    name, node = best
    size = (node.end_lineno or node.lineno) - node.lineno
    header = first <= node.body[0].lineno - 1 and first >= node.lineno - len(getattr(node, "decorator_list", []))
    if isinstance(node, _FUNCTIONS) and size > LONG_FUNCTION and not header and not prose:
        part = _slice(node, first, last)
        return Anchor((first, last), name, digest("slice", part), _used_names(part))
    whole = _outline(node)
    return Anchor((first, last), name, digest(whole, extra), _used_names(whole) if isinstance(node, _FUNCTIONS) else frozenset())


def _indent_anchor(path: str, lines: list[str], first: int, last: int) -> Anchor:
    """Python 이 아닌 글: 마크다운은 그 문단, 나머지는 들여쓰기로 가른 바깥 덩어리."""
    if path.endswith((".md", ".txt", ".rst")):
        start, end = first, last
        while start > 1 and lines[start - 2].strip() and not lines[start - 2].startswith("#"):
            start -= 1
        while end < len(lines) and lines[end].strip() and not lines[end].startswith("#"):
            end += 1
        if lines[first - 1].lstrip().startswith("|"):  # 표는 그 줄만
            start, end = first, last
        title = next((lines[i].lstrip("# ") for i in range(first - 1, -1, -1) if lines[i].startswith("#")), None)
        return Anchor((first, last), title, digest(" ".join(" ".join(lines[start - 1 : end]).split())))
    indent = lambda line: len(line) - len(line.lstrip())
    start = first
    while start > 1 and (not lines[start - 1].strip() or indent(lines[start - 1]) > 0):
        start -= 1
    end = last
    while end < len(lines) and (not lines[end].strip() or indent(lines[end]) > 0):
        end += 1
    block = [re.sub(r"\s+", " ", line).strip() for line in lines[start - 1 : end + 1]]
    block = [line for line in block if line and not line.startswith(("//", "*", "/*", "#"))]
    return Anchor((first, last), lines[start - 1].strip()[:80] or None, digest(*block))


def find_anchor(path: str, text: str, match: str) -> Anchor:
    """글자가 있는 자리와 그 둘레의 지문."""
    index = text.find(match)
    if index < 0:
        raise NotFound(match)
    lead = len(match) - len(match.lstrip("\n"))
    first = text.count("\n", 0, index + lead) + 1
    last = first + match.strip("\n").count("\n")
    lines = text.splitlines()
    if path.endswith(".py"):
        anchor = _python_anchor(text, first, last, "\n".join(lines[first - 1 : last]))
        if anchor:
            return anchor
    return _indent_anchor(path, lines, first, last)
