"""The catalog is stable across physical layout changes."""
import csv
from zipfile import ZipFile

import pytest

import library_layout as layout
from library_assets import stage
from local_library import inventory


def test_shared_media_layout(tmp_path, monkeypatch):
    monkeypatch.setattr(layout, "ROOT", tmp_path)
    root = tmp_path / "cytus2_work/resources"
    monkeypatch.setattr(layout, "RESOURCES", root)
    audio = "01 曲目音频/demo/sound.flac"
    sound = "05 其他音效/assets/click.wav"
    config = "07 文本与配置/assets/test.json"
    packed = tmp_path / "viewer/public/media/audio/tracks/demo/sound.flac.zip"
    packed.parent.mkdir(parents=True)
    packed.write_bytes(b"bank")
    apk = tmp_path / "sample.apk"
    with ZipFile(apk, "w") as z:
        z.writestr("assets/test.json", b"{}")
        z.writestr("assets/click.wav", b"sample")
        z.writestr("assets/../invalid.wav", b"invalid")
    stage(apk, tmp_path / "ui", root)
    assert (root / "config/assets/test.json").read_bytes() == b"{}"
    assert (tmp_path / "viewer/public/media/audio/sound/effects/assets/click.wav").is_file()
    with (root / "文件清单.csv").open("w", encoding="utf8", newline="") as f:
        csv.writer(f).writerows([["header"], [sound, 6, "demo", "", "click"]])
    rows = list(inventory(root))
    assert [rel for _, rel, _, _ in rows] == [sound, audio, config]
    for path, rel, _, _ in rows:
        assert layout.asset_path(root, rel + (".zip" if rel == audio else "")) == path
    with pytest.raises(ValueError):
        layout.asset_path(root, "01 曲目音频/../secret")
