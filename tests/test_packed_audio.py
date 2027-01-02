"""Storage and cleanup tests with small synthetic inputs, without game assets."""

import json
from pathlib import Path
from zipfile import ZipFile

import compact_library
import local_library as library
import packed_audio as audio
from windows_setup import clean_staging

BANK = b"FSB5" + b"\0" * 4 + b"\1\0\0\0" + b"sample"


def test_compact_index_keeps_song_id_and_physical_path(tmp_path):
    root = tmp_path / "library"
    cache = tmp_path / "cache"
    name = "01 audio/pack/pack_001 - Demo.flac"
    song = root / name
    song.parent.mkdir(parents=True)
    song.write_bytes(b"example" * 1000)
    rows = library.build(root, cache, {}, {}, set())
    audio.pack(cache / "verified-audio/0.zip", BANK, {
        "original": name, "sha256": audio.digest(song), "name": "pack_001", "seconds": 3.5,
    })
    compact_library.publish(rows, root, cache)
    assert not song.exists()
    row, = library.build(root, cache, {}, {}, {"songdata_pack_001.ab"})
    assert row["id"] == 0 and row["extra"] and row["seconds"] == 3.5
    assert row["path"] == name and row["storage"] == name + ".zip"
    with ZipFile(root / row["storage"]) as bank:
        assert bank.read("clip.fsb") == BANK


def test_existing_edits_never_retired(tmp_path):
    root = tmp_path / "lib"
    cache = tmp_path / "cache"
    original = root / "05 test/effect.wav"
    original.parent.mkdir(parents=True)
    original.write_bytes(b"before")
    rows = library.build(root, cache, {}, {}, set())
    audio.pack(cache / "verified-audio/0.zip", BANK,
               {"original": rows[0]["path"], "sha256": audio.digest(original)})
    original.write_bytes(b"edited")
    compact_library.publish(rows, root, cache)
    assert original.read_bytes() == b"edited"
    assert "storage" not in json.loads((cache / "index.json").read_bytes())[0]


def test_cleanup_only_matches_exact_archive_members(tmp_path: Path):
    apk = tmp_path / "game.apk"
    with ZipFile(apk, "w") as z:
        z.writestr("assets/assetpack/songdata_demo.ab", b"one")
        z.writestr("assets/bin/Data/sharedassets0.assets.split1", b"tail")
        z.writestr("assets/bin/Data/sharedassets0.assets.split0", b"head")
    for folder in ("ab", "media_bundles", "uidata"):
        (tmp_path / folder).mkdir()
    correct = tmp_path / "ab/songdata_demo.ab"
    changed = tmp_path / "media_bundles/songdata_demo.ab"
    split = tmp_path / "uidata/sharedassets0.assets"
    extra = tmp_path / "uidata/unrelated"
    correct.write_bytes(b"one")
    changed.write_bytes(b"two")
    split.write_bytes(b"headtail")
    extra.write_bytes(b"unchanged")
    assert clean_staging([apk], tmp_path) == 11
    assert not correct.exists() and not split.exists()
    assert changed.read_bytes() == b"two" and extra.read_bytes() == b"unchanged"
    assert clean_staging([apk], tmp_path) == 0
