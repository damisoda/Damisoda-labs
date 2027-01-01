"""예시 프로젝트를 임시 저장소로 옮겨 쓴다. 예시의 코드와 기록은 실제로 돌려서 얻은 것이다."""

import shutil
import subprocess
from pathlib import Path

import pytest

from dlabs import workspace
from dlabs.build import build, build_run, write_lock
from dlabs.query import Engine
from dlabs.store import Store

EXAMPLES = Path(__file__).parent.parent / "examples"


class Lab:
    def __init__(self, root: Path):
        self.root = root / "faq-search"
        shutil.copytree(EXAMPLES / "faq-search", self.root, ignore=shutil.ignore_patterns("__pycache__"))
        shutil.copy(EXAMPLES / "dlabs.yaml", root / "dlabs.yaml")
        self.config = root / "dlabs.yaml"
        self.project = workspace.load(self.config).project("faq-search")
        self.git("init", "-q")
        self.commit("처음")

    def git(self, *args: str) -> str:
        who = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        return subprocess.run(["git", "-C", str(self.root), *who, *args], check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, message: str) -> str:
        self.git("add", "-A")
        self.git("commit", "-qm", message)
        return self.git("rev-parse", "HEAD")

    def edit(self, path: str, old: str, new: str) -> None:
        file = self.root / path
        text = file.read_text(encoding="utf-8")
        assert text.count(old) == 1, (path, old)
        file.write_text(text.replace(old, new), encoding="utf-8")

    def accept(self) -> None:
        built = build(self.project, lock={})
        write_lock(self.project, built.now, self.git("rev-parse", "HEAD"))

    def save(self, rev: str | None = None) -> str:
        return Store(self.project).save(build(self.project, rev).doc)

    def import_run(self) -> str:
        fragment, items = build_run(self.project, self.root / "forgot-password.json")
        Store(self.project).save_run("run:forgot-password", fragment, items)
        return "run:forgot-password"

    def engine(self) -> Engine:
        return Engine(workspace.load(self.config))


@pytest.fixture
def lab(tmp_path: Path) -> Lab:
    return Lab(tmp_path)
