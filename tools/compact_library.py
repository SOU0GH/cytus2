"""Migrate existing local exports only when an exact, byte-identical restore succeeds."""

from __future__ import annotations

import argparse
import csv
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import packed_audio as audio
from library_layout import asset_path
from local_library import CACHE, EXTRA, LIBRARY, ROOT, WORK, bundles, song_db

STAGING = CACHE / "verified-audio"


def prepare_one(task):
    import UnityPy

    row, source, original_name, title, artist, apk = task
    original = asset_path(LIBRARY, row["path"])
    packed = STAGING / f"{row['id']}.zip"
    try:
        with TemporaryDirectory(dir=STAGING) as tmp:
            trial = Path(tmp) / "bank.zip"
            restored = Path(tmp) / original.name
            for obj in UnityPy.load(str(source)).objects:
                if obj.type.name != "AudioClip":
                    continue
                clip = obj.read()
                if clip.m_Name != original_name:
                    continue
                with ZipFile(apk) as z:
                    data = audio.raw_clip(clip, z)
                if not audio.supported(data) or len(data) >= row["size"]:
                    continue
                info = audio.info_for(clip, title, artist)
                if row.get("seconds"):
                    info["seconds"] = row["seconds"]
                info["original"] = row["path"]
                info["sha256"] = audio.digest(original)
                audio.pack(trial, data, info)
                audio.render(trial, restored)
                if trial.stat().st_size < row["size"] and audio.digest(restored) == info["sha256"]:
                    trial.replace(packed)
                    return row["size"] - packed.stat().st_size
        return 0
    except Exception as exc:
        print(f"Keep {original.name}: {exc}", flush=True)
        return 0


def prepare(rows, apk):
    STAGING.mkdir(parents=True, exist_ok=True)
    names = {}
    manifest = LIBRARY / "文件清单.csv"
    if manifest.is_file():
        with manifest.open(encoding="utf-8-sig", newline="") as handle:
            names = {line[0].replace("\\", "/"): line[4] for line in csv.reader(handle) if len(line) == 5}
    songs = song_db(ROOT / "build/db/song.jsonl")
    extra = dict(bundles(EXTRA))
    tasks = []
    for row in rows:
        if row["ext"] not in {"wav", "flac"} or row.get("storage"):
            continue
        path = asset_path(LIBRARY, row["path"])
        src = row["src"]
        if not src or Path(src).name != src or not path.is_file() or path.is_symlink():
            continue
        if path.stat().st_size != row["size"]:
            continue
        source = extra.get(src, WORK / "ab" / src)
        if not source.is_file():
            source = WORK / "uidata" / src
        if not source.is_file():
            continue
        name = names.get(row["path"], path.stem.split(" - ")[0])
        song = songs.get(src[9:-3].lower(), {})
        tasks.append((row, source, name, song.get("name", name), song.get("artist", ""), apk))
    saved = count = 0
    with ProcessPoolExecutor(max_workers=min(4, os.cpu_count() or 1)) as pool:
        for n, size in enumerate(pool.map(prepare_one, tasks), 1):
            saved += size
            count += bool(size)
            if n % 50 == 0 or n == len(tasks):
                print(f"[{n}/{len(tasks)}] {count} verified, {saved/1024**3:.2f} GiB recoverable", flush=True)


def publish(rows, library=LIBRARY, cache=CACHE):
    """Commit the new index before retiring any exact exports. Keep changed or unknown files."""
    staging = cache / "verified-audio"
    retired = []
    for row in rows:
        if row["ext"] not in {"flac", "wav"} or not row["path"].startswith(("01 ", "05 ")):
            continue
        original = asset_path(library, row["path"])
        if not original.is_file() or original.is_symlink():
            continue
        dest = original.with_name(original.name + ".zip")
        trial = staging / f"{int(row['id'])}.zip"
        if not trial.is_file() or trial.is_symlink() or dest.exists():
            continue
        try:
            info = audio.metadata(trial)
            if info.get("original") != row["path"] or audio.digest(original) != info["sha256"]:
                continue
            with ZipFile(trial) as z:
                if z.testzip():
                    continue
            stat = original.stat()
            trial.rename(dest)
            row.update(storage=row["path"] + ".zip", size=dest.stat().st_size)
            retired.append((original, stat, row["size"]))
        except (OSError, ValueError) as exc:
            print(f"保留原文件 {original.name}: {exc}")
    if not retired:
        return
    tmp = cache / "index.compact.tmp"
    tmp.write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")), "utf-8")
    tmp.replace(cache / "index.json")
    saved = 0
    for original, before, size in retired:
        try:
            current = original.stat()
            if (os.path.samestat(current, before) and current.st_mtime_ns == before.st_mtime_ns
                    and current.st_size == before.st_size and not original.is_symlink()):
                original.unlink()
                saved += before.st_size - size
        except OSError as exc:
            print(f"保留占用中的文件 {original.name}: {exc}")
    print(f"  已转换 {len(retired)} 个音频文件，减少 {saved / 1024**3:.2f} GiB。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    options = parser.parse_args()
    prepare(json.loads((CACHE / "index.json").read_bytes()), options.apk)
