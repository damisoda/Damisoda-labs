"""작업 공간: 어느 프로젝트가 이 컴퓨터의 어디에 있는지. 저장소에 올리지 않는 개인 설정이다."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml


class WorkspaceError(ValueError):
    pass


@dataclass(frozen=True)
class Project:
    id: str
    manifest: Path
    store: Path
    repos: dict[str, Path]
    files: dict[str, Path] = field(default_factory=dict)
    collectors: tuple[Path, ...] = ()

    @property
    def lock(self) -> Path:
        return self.manifest.with_suffix(".lock.json")


@dataclass(frozen=True)
class Workspace:
    projects: dict[str, Project]

    def project(self, pid: str) -> Project:
        if pid not in self.projects:
            raise WorkspaceError(f"없는 프로젝트: {pid}. 있는 것: {', '.join(self.projects)}")
        return self.projects[pid]


def load(path: str | Path | None = None) -> Workspace:
    file = Path(path or os.environ.get("DLABS_WORKSPACE") or "dlabs.yaml").expanduser().resolve()
    if not file.is_file():
        raise WorkspaceError(f"작업 공간 파일이 없다: {file}")
    raw: dict[str, Any] = yaml.safe_load(file.read_text(encoding="utf-8"))
    place = lambda p: (file.parent / Path(p).expanduser()).resolve()
    store = place(raw.get("store", ".dlabs"))
    return Workspace(
        {
            pid: Project(
                id=pid,
                manifest=place(p["manifest"]),
                store=store / pid,
                repos={k: place(v) for k, v in p["repos"].items()},
                files={k: place(v) for k, v in (p.get("files") or {}).items()},
                collectors=tuple(place(c) for c in p.get("collectors") or []),
            )
            for pid, p in raw["projects"].items()
        }
    )
