"""Map stable catalog paths to the media and work directories."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RESOURCES = ROOT / "cytus2_work/resources"
LEGACY = ROOT / "未分类"
# Keep existing installations readable until their media has been moved.
LIBRARY = LEGACY if LEGACY.is_dir() and not RESOURCES.exists() else RESOURCES
LAYOUT = json.loads(Path(__file__).with_suffix(".json").read_text("utf-8"))


def category(root: Path, name: str) -> Path:
    if root == RESOURCES:
        folder = ROOT / LAYOUT[name]
        base = ROOT / "viewer/public/media" if LAYOUT[name].startswith("viewer/") else root
    else:
        folder, base = root / name, root
    if not folder.resolve().is_relative_to(base.resolve()):
        raise ValueError(f"Category outside library: {name}")
    return folder


def asset_path(root: Path, logical: str) -> Path:
    """Resolve a catalog entry without allowing a path outside its category."""
    group, _, relative = logical.replace("\\", "/").partition("/")
    if not group or group in (".", "..") or ":" in logical or not relative:
        raise ValueError(logical)
    folder = category(root, group)
    target = folder / relative
    if not target.resolve().is_relative_to(folder.resolve()):
        raise ValueError(logical)
    return target


def categories(root: Path):
    if root == RESOURCES:
        for name in sorted(LAYOUT):
            yield name, category(root, name)
    else:
        for folder in sorted(root.glob("[0-9][0-9] *")):
            yield folder.name, folder
