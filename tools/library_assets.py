"""Optional supplementary exports for local_library.py. No inputs are bundled."""

from __future__ import annotations

import argparse
import errno
import re
import shutil
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

import packed_audio as audio
from setup_progress import progress
from export_pool import ordered
from library_layout import asset_path, category
from local_library import LIBRARY, ROOT, WORK, safe_name, song_db, stage_copy

MEDIA_ONLY = ("osattachments_", "imattachments_", "video_story_",
               "video_endplay_", "video_songselect_", "video_title_", "video_trueend_",
               "video_oasystem_", "illustration_", "broken_illustration_")
UI = WORK / "uidata"
RAW = "09 其他原始数据"
UNITY = re.compile(
    r"assets/bin/Data/([0-9a-f]{32}|(?:sharedassets\d+|resources|globalgamemanagers)"
    r"(?:\.assets)?|level\d+)(\.resource|\.resS)?(?:\.split(\d+))?"
)


def stage(apk: Path, ui: Path, library: Path, hashes=None) -> None:
    """Collect Unity streams and simple resources. Reject unsafe archive paths."""
    parts = {}
    with ZipFile(apk) as z:
        for member in progress(z.infolist(), "整理 APK 文件"):
            name = member.filename
            if member.is_dir() or any(
                not p or p in {".", ".."} or "\\" in p or ":" in p for p in name.split("/")
            ):
                continue
            match = UNITY.fullmatch(name)
            if match:
                target = ui / (match[1] + (match[2] or ""))
                parts.setdefault(target, []).append((int(match[3] or 0), name))
                continue
            if name.startswith("res/"):
                group = "08 安卓资源"
            elif name.startswith("assets/") and not name.startswith("assets/assetpack/"):
                groups = {".gif": "06 动图", ".wav": "05 其他音效", ".json": "07 文本与配置"}
                group = groups.get(Path(name).suffix.lower(), RAW)
            else:
                continue
            target = asset_path(library, f"{group}/{name}")
            if target.exists():
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with TemporaryDirectory(dir=target.parent) as staging:
                temp = Path(staging) / "raw"
                with z.open(member) as src, temp.open("xb") as out:
                    shutil.copyfileobj(src, out)
                temp.replace(target)
        ui.mkdir(parents=True, exist_ok=True)
        for target, chunks in progress(parts.items(), "合并 Unity 资源"):
            if target.exists():
                continue
            with TemporaryDirectory(dir=ui) as staging:
                temp = Path(staging) / "part"
                stage_copy(z, [name for _, name in sorted(chunks)], temp, target, hashes)


def write_file(logical: str, data: bytes) -> None:
    target = asset_path(LIBRARY, logical)
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)


def export_object(obj, source: Path, songs: dict, records: list, compact=False) -> None:
    kind = obj.type.name
    tap = source.name.lower() == "tapfxsounds.ab" and kind == "AudioClip"
    if kind == "AssetBundle" or (
        source.suffix == ".ab" and kind in {"TextAsset", "AudioClip"} and not tap
    ):
        return
    if kind not in {"Sprite", "AudioClip", "VideoClip", "Texture2D", "TextAsset", "Font", "Mesh"}:
        records.append((f"{kind}/{source.name}/{obj.path_id}.bin", obj.get_raw_data()))
        return
    obj_data = obj.read()
    name = safe_name(obj_data.m_Name or str(obj.path_id))
    base = f"{name}_{source.stem[:24]}_{obj.path_id}"
    if kind in {"Texture2D", "Sprite"}:
        # Dynamic font atlases are empty until Unity renders a glyph.
        if kind == "Texture2D" and (obj_data.m_Width == 0 or obj_data.m_Height == 0):
            return
        if kind == "Sprite":
            group = "12 图集切片"
        elif name.lower() in songs:
            group = "02 曲绘大图"
        else:
            group = "03 界面及其他贴图"
        if kind == "Texture2D" and re.fullmatch(r"[0-9a-f]{32}", source.stem):
            base = f"{name}_{source.stem[:8]}_{obj_data.m_Width}x{obj_data.m_Height}"
        target = asset_path(LIBRARY, f"{group}/{safe_name(source.stem)}/{base}.png")
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            obj_data.image.save(target, compress_level=2)
    elif kind == "AudioClip":
        if tap:
            base = f"tapfxsounds/{name}_tapfxsou"
        suffix = "" if tap else "_0"
        if compact:
            raw = audio.raw_clip(obj_data)
            if audio.supported(raw):
                target = asset_path(LIBRARY, f"05 其他音效/{base}{suffix}.wav")
                packed = target.with_suffix(".wav.zip")
                if not target.exists() and not packed.exists():
                    audio.pack(packed, raw, dict(audio.info_for(obj_data), source=source.name))
                return
        for i, (key, sample) in enumerate(obj_data.samples.items()):
            ext = ".wav" if key.lower().endswith(".wav") else ".bin"
            suffix = "" if tap and i == 0 else f"_{i}"
            write_file(f"05 其他音效/{base}{suffix}{ext}", sample)
    elif kind == "VideoClip":
        from UnityPy.helpers.ResourceReader import get_resource_data

        resource = obj_data.m_ExternalResources
        raw = get_resource_data(
            resource.m_Source, obj.assets_file, resource.m_Offset, resource.m_Size
        )
        ext = ".mp4" if raw[4:8] == b"ftyp" else ".webm"
        write_file(f"04 补充影片/{base}" + ext, raw)
    elif kind == "TextAsset":
        raw = obj_data.m_Script
        if isinstance(raw, str):
            raw = raw.encode("utf-8", "surrogateescape")
        ext = ".bin" if b"\0" in raw else ".txt"
        write_file(f"07 文本与配置/{base}" + ext, raw)
    elif kind == "Font" and obj_data.m_FontData:
        raw = bytes(obj_data.m_FontData)
        ext = ".otf" if raw.startswith(b"OTTO") else ".ttf"
        write_file(f"10 字体/{base}" + ext, raw)
    elif kind == "Mesh":
        write_file(f"11 模型/{base}.obj", obj_data.export().encode())


def init_export(songs, compact, library):
    global _songs, _compact, LIBRARY
    _songs, _compact, LIBRARY = songs, compact, library


def export_source(source):
    import UnityPy

    # Buffer only miscellaneous Unity records. The parent owns objects.zip.
    records = []
    errors = 0
    try:
        for obj in UnityPy.load(str(source)).objects:
            try:
                export_object(obj, source, _songs, records, _compact)
            except Exception as exc:
                if getattr(exc, "errno", None) == errno.ENOSPC:
                    raise
                print(f"{source.name}/{obj.path_id}: {exc}", file=sys.stderr)
                errors += 1
    except Exception as exc:
        if getattr(exc, "errno", None) == errno.ENOSPC:
            raise
        print(f"{source.name}: {exc}", file=sys.stderr)
        errors += 1
    return records, errors


def main() -> None:

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk", type=Path, action="append", help="Stage local UI and raw resources")
    parser.add_argument("--compact", action="store_true", help="Keep original FMOD sound banks")
    args = parser.parse_args()
    for path in args.apk or []:
        stage(path, UI, LIBRARY)
    songs = song_db(ROOT / "build/db/song.jsonl")
    jobs = [p for p in UI.glob("*") if p.is_file() and p.suffix not in {".resS", ".resource"}]
    # Avoid duplicating story images and cutscenes handled by the main exporter.
    handled = ("songdata_", *MEDIA_ONLY)
    jobs.extend(p for p in (WORK / "ab").glob("*.ab") if not p.name.startswith(handled))
    if not jobs:
        parser.error("No staged files. Supply --apk or populate cytus2_work/uidata first.")
    dest = category(LIBRARY, "13 Unity 对象数据") / "objects.zip"
    dest.parent.mkdir(parents=True, exist_ok=True)
    errors = 0
    temp = dest.with_suffix(".tmp")
    with ZipFile(temp, "w", ZIP_DEFLATED, compresslevel=1) as archive:
        results = ordered(export_source, sorted(jobs), 768, processes=True,
                          init=init_export, args=(set(songs), args.compact, LIBRARY))
        for records, skipped in progress(results, "导出贴图、音效和模型", total=len(jobs)):
            for name, data in records:
                archive.writestr(name, data)
            errors += skipped
    temp.replace(dest)
    print(f"{len(jobs)} inputs, {errors} skipped. Run tools/local_library.py to update the index.")


if __name__ == "__main__":
    main()
