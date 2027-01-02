"""The setup's input and launcher logic needs no real APK, external tools or network."""

from pathlib import Path
from zipfile import ZipFile

import pytest

import windows_setup as setup
from local_library import prepare_apk


def archive(path, names):
    with ZipFile(path, "w") as z:
        for name in names:
            z.writestr(name, b"example")


DATA = [
    "assets/assetpack/imdata.ab", "assets/assetpack/osdata.ab",
    "assets/assetpack/video_story_demo ending.ab",
    setup.SHARED + ".split0", setup.META,
]


def test_single_apk_and_bundle_spaces(tmp_path: Path):
    apk = tmp_path / "测试 安装包.APK"
    archive(apk, [*DATA, setup.LIBS[0]])
    archive(tmp_path / "other.apk", ["unrelated"])
    packages, inputs = setup.discover(tmp_path)
    assert packages == [apk]
    assert inputs == {setup.LIBS[0]: apk, setup.META: apk}
    assert prepare_apk(apk, tmp_path / "ab") == 3
    assert (tmp_path / "ab/video_story_demo ending.ab").read_bytes() == b"example"


def test_split_apks_and_missing_architecture(tmp_path: Path):
    base = tmp_path / "base.apk"
    archive(base, DATA)
    with pytest.raises(ValueError, match="架构包"):
        setup.discover(tmp_path)
    arch = tmp_path / "split_config.arm64_v8a.apk"
    archive(arch, [setup.LIBS[0]])
    packages, sources = setup.discover(tmp_path)
    assert set(packages) == {base, arch}
    assert sources[setup.LIBS[0]] == arch
    assert sources[setup.META] == base
    archive(tmp_path / "extra.apk", DATA)
    with pytest.raises(ValueError, match="多个 APK"):
        setup.discover(tmp_path)


def test_no_search_outside_root(tmp_path: Path):
    folder = tmp_path / "repo"
    folder.mkdir()
    archive(tmp_path / "game.apk", [*DATA, setup.LIBS[0]])
    with pytest.raises(ValueError, match="根目录"):
        setup.discover(folder)


def test_one_click_entry_points():
    start = (setup.ROOT / "Start.cmd").read_bytes()
    install = (setup.ROOT / "Setup.cmd").read_bytes()
    assert b'cd /d "%~dp0"' in start and b'call Setup.cmd --start' in start
    assert b"windows_setup.py" in install and b"start.mjs" in install
    assert b"\r\n" in start and b"\r\n" in install
    assert start.isascii() and install.isascii()
    assert (setup.ROOT / "tools/bootstrap.ps1").read_bytes().startswith(b"\xef\xbb\xbf")


def test_ready_installation_skips_setup(tmp_path, monkeypatch):
    apk = tmp_path / "official.apk"
    archive(apk, [*DATA, setup.LIBS[0]])
    archive(tmp_path / "older.apk", DATA)
    kit = tmp_path / ".local/oneclick"
    kit.mkdir(parents=True)
    (kit / "complete").write_bytes(setup.web_revision().encode())
    (kit / "inputs.json").write_text(
        setup.json.dumps({"apk": setup.resources.APK_SHA, "pack_version": setup.resources.PACK_VERSION, "packs": {}}))
    monkeypatch.setattr(setup, "ROOT", tmp_path)
    monkeypatch.setattr(setup, "KIT", kit)
    monkeypatch.setattr(setup, "EXTRA", tmp_path / "AssetBundles")
    monkeypatch.setattr(setup.resources, "ensure_resources", lambda *args: apk)
    monkeypatch.setattr(setup, "ready", lambda: True)
    monkeypatch.setattr(setup, "tools", lambda: pytest.fail("unexpected installation"))
    monkeypatch.setattr(setup.sys, "argv", ["windows_setup.py", "--start"])
    monkeypatch.setattr(setup.os, "environ", setup.os.environ.copy())
    setup.main()
    # An updated checkout refreshes only the web bundle, once per revision.
    calls = []
    monkeypatch.setattr(setup, "run", lambda *args, **kwargs: calls.append(args))
    monkeypatch.setattr(setup, "web_revision", lambda: "new-source")
    setup.main()
    setup.main()
    assert calls == [("node.exe", "node_modules/vite/bin/vite.js", "build")]


def test_early_cleanup_preserves_inputs_and_edits(tmp_path):
    apk = tmp_path / "game.apk"
    archive(apk, ["assets/assetpack/video_story_1.ab", "assets/assetpack/video_story_2.ab",
                  "assets/assetpack/songdata_keep.ab", "assets/assetpack/video_story_existing.ab"])
    ab = tmp_path / "ab"
    ab.mkdir()
    old = ab / "video_story_existing.ab"
    old.write_bytes(b"example")
    hashes = {}
    prepare_apk(apk, ab, hashes)
    edited = ab / "video_story_2.ab"
    edited.write_bytes(b"changed")
    assert setup.clean_staging([apk], tmp_path, hashes=hashes, media_only=True) == 7
    assert not (ab / "video_story_1.ab").exists()
    assert old.exists() and (ab / "songdata_keep.ab").exists()
    assert edited.read_bytes() == b"changed"


def test_prebuilt_requires_matching_assets(tmp_path, monkeypatch):
    import json
    monkeypatch.setattr(setup, "WEB", tmp_path)
    monkeypatch.setattr(setup, "web_revision", lambda: "rev")
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    files = {}
    for name in ("index.html", "assets/site.js"):
        (dist / name).write_bytes(b"test")
        files[name] = setup.hashlib.sha256(b"test").hexdigest()
    (dist / "prebuilt.json").write_text(json.dumps(dict(revision="rev", files=files)))
    assert setup.prebuilt_ready()
    (dist / "assets/site.js").write_bytes(b"other")
    assert not setup.prebuilt_ready()
