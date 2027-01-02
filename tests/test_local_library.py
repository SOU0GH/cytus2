"""Exercise the local library with synthetic inputs, without a game installation."""

import csv
import json
from pathlib import Path
from zipfile import ZipFile

import pytest

from cytus2db.errors import BuildError
from cytus2db.ext.commerce import _split_chart_id
from local_library import AUDIO, build, bundles, prepare_apk, safe_name


def test_prepare_apk_only_stages_flat_bundles(tmp_path: Path) -> None:
    apk = tmp_path / "input.apk"
    with ZipFile(apk, "w") as z:
        z.writestr("assets/assetpack/songdata_test_1.ab", b"demo")
        z.writestr("assets/assetpack/../other.ab", b"other")
        z.writestr("assets/assetpack/extra.txt", b"other")
    root = tmp_path / "ab"
    assert prepare_apk(apk, root) == 1
    assert list(root.iterdir()) == [root / "songdata_test_1.ab"]
    assert not (tmp_path / "other.ab").exists()
    assert safe_name("..") == "_"


def test_flat_and_nested_sources(tmp_path: Path) -> None:
    flat = tmp_path / "songdata_demo_1.ab"
    flat.touch()
    folder = tmp_path / "songdata_demo_2.ab"
    folder.mkdir()
    nested = folder / "cache.ab"
    nested.touch()
    assert dict(bundles(tmp_path)) == {flat.name: flat, folder.name: nested}


def test_inventory_and_audio_metadata(tmp_path: Path) -> None:
    root = tmp_path / "library"
    music = root / AUDIO / "demo"
    music.mkdir(parents=True)
    # Minimal STREAMINFO prefix describing 2.5 seconds.
    stream = ((44100 << 44) | 110250).to_bytes(8, "big")
    track = music / "demo_001_2 - Synthetic.flac"
    track.write_bytes(b"fLaC" + bytes(14) + stream)
    text = root / "07 notes" / "note.txt"
    text.parent.mkdir()
    text.write_text("note", encoding="utf-8")
    (root / ".private").write_bytes(b"hidden")
    (root / "07 notes" / ".env").write_bytes(b"hidden")
    with (root / "文件清单.csv").open("w", encoding="utf-8-sig", newline="") as f:
        rows = csv.writer(f)
        rows.writerow(["path", "size", "source", "type", "name"])
        rows.writerow(["../escape", 0, "absent", "", ""])
        rows.writerow([r"07 notes\note.txt", 0, "source", "TextAsset", "note"])
    cache = tmp_path / "cache"
    entries = build(
        root, cache, {"demo_001": {"name": "Synthetic", "artist": "Example"}},
        {"demo_001": {"file": "cover.webp"}}, {"songdata_demo_001.ab"},
    )
    assert json.loads((cache / "index.json").read_text("utf-8")) == entries
    assert len(entries) == 2
    note, song = entries
    assert note["id"] == 0 and note["size"] == 4 and note["src"] == "source"
    assert song["id"] == 1 and song["extra"] and song["seconds"] == 2.5
    assert song["title"] == "Synthetic [2]" and song["artist"] == "Example"
    assert song["thumb"] == "/media/cover.webp"
    assert song["path"] == track.relative_to(root).as_posix()


def test_empty_library(tmp_path: Path) -> None:
    assert build(tmp_path / "missing", tmp_path / "cache", {}, {}, set()) == []


def test_shop_recognizes_extended_chart_difficulties() -> None:
    assert _split_chart_id("demo_001_4,5,6", "item") == (
        "demo_001", ["Crash", "Dream", "Drop"]
    )
    with pytest.raises(BuildError):
        _split_chart_id("demo_001_7", "item")


def test_ui_split_streams_and_raw_resources(tmp_path: Path) -> None:
    from library_assets import stage

    apk = tmp_path / "demo.apk"
    with ZipFile(apk, "w") as z:
        z.writestr("assets/bin/Data/sharedassets0.assets.split1", b"b")
        z.writestr("assets/bin/Data/sharedassets0.assets.split0", b"a")
        z.writestr("assets/animation.gif", b"demo")
        z.writestr("res/../../../outside", b"bad")
        z.writestr("classes.dex", b"excluded")
    ui, root = tmp_path / "ui", tmp_path / "library"
    stage(apk, ui, root)
    assert (ui / "sharedassets0.assets").read_bytes() == b"ab"
    assert [f.name for f in root.rglob("*") if f.is_file()] == ["animation.gif"]
    assert not (tmp_path / "outside").exists()


def test_video_index_needs_no_generated_poster(tmp_path):
    folder = tmp_path / "library/04 videos"
    folder.mkdir(parents=True)
    (folder / "clip.mp4").write_bytes(b"local")
    cache = tmp_path / "cache"
    rows = build(folder.parent, cache, {}, {}, set())
    assert rows[0]["ext"] == "mp4" and rows[0]["thumb"] == ""
    assert not list(cache.glob("*.webp"))
