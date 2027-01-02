"""Build the optional local audio and asset catalog. Run from the repo root."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import packed_audio as audio
from setup_progress import progress
from library_layout import LIBRARY, ROOT, categories, category

AUDIO = "01 曲目音频"
CACHE = ROOT / "build" / "library"
WORK = ROOT / "cytus2_work"
EXTRA = ROOT / "AssetBundles"
MEDIA = Path(os.environ.get("CYTUS2_MEDIA_DIR", ROOT / "viewer/public/media"))


def stage_copy(archive, members, temp, target, hashes):
    """Hash bytes as extracted, so cleanup need not inflate the APK again."""
    digest = hashlib.sha256() if hashes is not None else None
    with temp.open("xb") as out:
        for member in members:
            with archive.open(member) as src:
                while data := src.read(1024 * 1024):
                    out.write(data)
                    if digest is not None:
                        digest.update(data)
    temp.replace(target)
    if digest is not None:
        hashes[target] = digest.digest()


def prepare_apk(apk: Path, dest: Path, hashes=None) -> int:
    """Copy flat asset-pack bundles only, never arbitrary archive members."""
    dest.mkdir(parents=True, exist_ok=True)
    count = 0
    with ZipFile(apk) as archive:
        members = [item for item in archive.infolist()
                   if re.fullmatch(r"assets/assetpack/[\w. -]+\.ab", item.filename)]
        for item in progress(members, "提取 APK", weight=lambda member: member.file_size):
            target = dest / Path(item.filename).name
            if not target.exists():
                with TemporaryDirectory(dir=dest) as staging:
                    tmp = Path(staging) / "bundle"
                    stage_copy(archive, [item], tmp, target, hashes)
            count += 1
    return count


def bundles(folder: Path):
    """Accept both flat bundles and Unity's songdata_*.ab/<hash>.ab cache."""
    for path in sorted(folder.glob("songdata_*.ab")):
        if path.is_file():
            yield path.name, path
        elif path.is_dir():
            versions = [f for f in path.glob("*.ab") if f.is_file()]
            if versions:
                yield path.name, max(versions, key=lambda f: (f.stat().st_mtime_ns, f.name))


def song_db(path: Path) -> dict:
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8") as src:
        return {s["game_id"].lower(): s for s in map(json.loads, src)}


def safe_name(name: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip()[:98].strip(". ") or "_"


def export_song(source: str, bundle: Path, songs: dict, library: Path, compact=False, charts=None, flags=None) -> int:
    import UnityPy

    key = source[9:-3].lower()
    meta = songs.get(key, {})
    folder = category(library, AUDIO) / safe_name(key.split("_")[0])
    folder.mkdir(parents=True, exist_ok=True)
    count = 0
    objects = list(UnityPy.load(str(bundle)).objects)
    if charts:
        from chart_library import export_objects
        # The chart indexer still retries missing or invalid charts independently.
        try:
            export_objects(objects, charts, CACHE / "charts", flags)
        except Exception as exc:
            print(f"{source}: 谱面留待索引阶段重试：{exc}", file=sys.stderr)
    for obj in objects:
        if obj.type.name != "AudioClip":
            continue
        clip = obj.read()
        name = clip.m_Name or key
        stem = safe_name(name + (" - " + meta["name"] if meta else ""))
        info = audio.info_for(clip, meta.get("name", name), meta.get("artist", ""))
        if compact:
            target = folder / (stem + ".flac")
            packed = target.with_suffix(".flac.zip")
            if packed.exists() or target.exists():
                count += 1
                continue
            raw = audio.raw_clip(clip)
            if audio.supported(raw):
                audio.pack(packed, raw, dict(info, source=source))
                count += 1
                continue
        for i, data in enumerate(clip.samples.values()):
            dest = folder / (stem + (f"_{i}" if i else "") + ".flac")
            if not dest.exists():
                with TemporaryDirectory(dir=folder) as tmp:
                    temp = Path(tmp) / "audio.flac"
                    audio.encode(data, temp, info)
                    temp.replace(dest)
            count += 1
    return count


def duration(path: Path) -> float:
    # FLAC STREAMINFO: sample rate (20 bits), channels + bit depth (8), samples (36).
    with path.open("rb") as f:
        header = f.read(26)
    if len(header) != 26 or header[:4] != b"fLaC" or header[4] & 0x7F:
        return 0
    value = int.from_bytes(header[18:26], "big")
    rate = value >> 44
    return round((value & ((1 << 36) - 1)) / rate, 3) if rate else 0


def inventory(root: Path):
    """Prefer existing CSV order. Only index actual files under numbered folders."""
    listed = {}
    manifest = root / "文件清单.csv"
    if manifest.is_file():
        with manifest.open(encoding="utf-8-sig", newline="") as f:
            rows = csv.reader(f)
            next(rows, None)
            for row in rows:
                if len(row) == 5:
                    listed[row[0].replace("\\", "/")] = (row[2], row[4])
    files = {}
    for group, folder in categories(root):
        resolved = folder.resolve()
        if not folder.is_dir() or folder.is_symlink():
            continue
        for f in sorted(folder.rglob("*")):
            rel = Path(group) / f.relative_to(folder)
            if any(part.startswith(".") for part in rel.parts) and rel.as_posix() not in listed:
                continue
            if f.is_file() and f.resolve().is_relative_to(resolved) and not f.is_symlink():
                key = rel.as_posix()
                # Keep the original logical filename, CSV order, IDs and chart links.
                if key.startswith(("01 ", "05 ")) and key.endswith((".flac.zip", ".wav.zip")):
                    files.setdefault(key[:-4], f)
                else:
                    files[key] = f
    for rel in dict.fromkeys([*listed, *files]):
        if rel in files:
            src, name = listed.get(rel, ("", files[rel].stem.split(" - ")[0]))
            yield files[rel], rel, src, name


def build(root: Path, cache: Path, songs: dict, covers: dict, extra: set[str]) -> list:
    cache.mkdir(parents=True, exist_ok=True)
    index = cache / "index.json"
    entries = []
    for i, (path, rel, src, name) in enumerate(progress(inventory(root), "生成索引")):
        ext = Path(rel).suffix[1:].lower()
        packed = path.suffix == ".zip" and ext in {"wav", "flac"}
        info = audio.metadata(path) if packed else {}
        if packed:
            src = info.get("source", src)
            name = info["name"]
        item = dict(id=i, path=rel, size=path.stat().st_size, src=src, ext=ext, thumb="")
        if packed:
            item["storage"] = rel + ".zip"
        if ext in {"png", "gif"}:
            item["thumb"] = f"/library-data/file/{i}"
        if ext == "flac":
            key = name.lower()
            if src.lower().startswith("songdata_"):
                key = src[9:-3].lower()
            elif key not in songs and key.rpartition("_")[0] in songs:
                key = key.rpartition("_")[0]
            meta = songs.get(key, {})
            bundle = src or f"songdata_{key}.ab"
            suffix = f" [{name[len(key)+1:]}]" if name.lower().startswith(key + "_") else ""
            item.update(
                src=bundle, title=meta.get("name", name) + suffix, artist=meta.get("artist", ""),
                pack=key.split("_")[0], seconds=info["seconds"] if packed else duration(path), extra=bundle.lower() in extra,
            )
            if key in covers:
                item["thumb"] = "/media/" + covers[key]["file"]
        entries.append(item)
    # If upstream media was not exported, reuse locally generated cover previews.
    fallback = {}
    for item in entries:
        if item["path"].startswith("02 ") and item["thumb"]:
            key = Path(item["path"]).stem.lower().split("_")
            fallback.setdefault("_".join(key[:2]), item["thumb"])
    for item in entries:
        if item["ext"] == "flac" and not item["thumb"]:
            item["thumb"] = fallback.get(item["src"][9:-3].lower(), "")
    tmp = index.with_suffix(".tmp")
    tmp.write_text(json.dumps(entries, ensure_ascii=False, separators=(",", ":")), "utf-8")
    tmp.replace(index)
    return entries


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk", type=Path, action="append", help="Stage .ab files in cytus2_work/ab")
    parser.add_argument("--import-songs", action="store_true", help="Convert local AudioClips to FLAC")
    parser.add_argument("--compact", action="store_true", help="Store original FMOD banks for on-demand playback")
    parser.add_argument("--with-charts", action="store_true", help="Read charts alongside audio")
    args = parser.parse_args()
    for path in args.apk or []:
        print(f"{path.name}: {prepare_apk(path, WORK / 'ab')} bundles")
    if args.apk and not args.import_songs:
        return 0
    songs = song_db(ROOT / "build/db/song.jsonl")
    manifest = MEDIA / "manifest.json"
    covers = json.loads(manifest.read_text("utf-8")).get("songCovers", {}) if manifest.exists() else {}
    extra = dict(bundles(EXTRA))
    errors = 0
    flags = {}
    if args.import_songs:
        if not shutil.which("ffmpeg"):
            parser.error("ffmpeg is required on PATH")
        sources = dict(bundles(WORK / "ab")) | dict(bundles(WORK / "media_bundles")) | extra
        charts = {}
        if args.with_charts:
            from chart_library import chart_key
            (CACHE / "charts").mkdir(exist_ok=True, parents=True)
            with (ROOT / "build/db/chart.jsonl").open(encoding="utf-8") as stream:
                for row in map(json.loads, stream):
                    pair = chart_key(row)
                    if pair:
                        song, key = pair
                        charts.setdefault(f"songdata_{song}.ab", set()).add(key)
        for number, (source, path) in enumerate(progress(sources.items(), "导入曲目"), 1):
            if number % 25 == 0:
                print(f"[{number}/{len(sources)}] FLAC", flush=True)
            try:
                print(f"{source}: {export_song(source, path, songs, LIBRARY, args.compact, charts.get(source), flags)}")
            except Exception as exc:
                print(f"{source}: {exc}", file=sys.stderr)
                errors += 1
    entries = build(LIBRARY, CACHE, songs, covers, {name.lower() for name in extra})
    print(f"{len(entries)} files, {sum(e['ext'] == 'flac' for e in entries)} tracks, {errors} errors")
    if args.with_charts and not errors:
        import chart_library
        chart_library.main(flags)
    return int(errors > 0)


if __name__ == "__main__":
    sys.exit(main())
