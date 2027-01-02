"""Index the local chart TextAssets and match them to actual FLAC recordings."""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path
from zipfile import BadZipFile

from setup_progress import progress
from library_layout import category
from local_library import CACHE, EXTRA, LIBRARY, ROOT, WORK, bundles
from chart_animations import read_animations

DIFFICULTIES = ("Easy", "Hard", "Chaos", "Glitch", "Crash", "Dream", "Drop")
FRAMES = {
    "goldJudgment": "PERFECT_Gold_top",
    "click": "Note-Click-Enter-Textures-Click_in",
    "hold": "Note-Hold-Enter-Textures-Hold_Note-Hold_in",
    "long": "Note-LongHold-Enter-Textures-LongHold_in-LongHold_in",
    "drag": "Note-Drag-Enter-Textures-Drag_in",
    "child": "Note-DragChild-Textures-DragChild_in",
    "flick": "Note-Flick-Enter-Textures-Flick_in",
    "bloom": "Note-Click-Bloom-Textures-Click_Boom",
    "dragBloom": "Note-Drag-Bloom-Textures-Drag_Boom",
    "holdBloom": "Note-Hold-Bloom-Textures-Hold_Boom",
    "longBloom": "Note-LongHold-Bloom-Textures-LongHold_Boom",
    "flickBloom": "Note-Flick-Bloom-Textures-Flick_BoomR",
    "fire": "Note-Hold-Holding-Textures-Hold_Fire-Hold_Fire",
    "longFire": "Note-LongHold-Holding-Textures-LongHold_Fire-LongHold_Fire",
    "holdButton": "Note-Hold-Holding-Textures-Hold_Button_in-Hold_Button_in",
    "longButton": "Note-LongHold-Holding-Textures-LongHold_Button_in-LongHold_Button_in",
    "holdBack": "Note-Hold-Holding-Textures-Hold_Back-Hold_Back",
    "longBack": "Note-LongHold-Holding-Textures-LongHold_Back_in-LongHold_Back_in",
    "longBackLoop": "Note-LongHold-Holding-Textures-LongHold_Back_loop-LongHold_Back_loop",
}


def special_chart(data):
    if data.get("is_start_without_ui"):
        return True
    if any(e["type"] >= 2 for order in data.get("event_order_list", [])
           for e in order.get("event_list", [])):
        return True
    return any((p.get("PositionFunction") or {}).get("Arguments", [1, 0]) != [1, 0]
               for p in data.get("page_list", []))


def sprite_frames(entries):
    # Sprite filenames include the animation frame, then source and/or path ID.
    lookup = {v.lower(): k for k, v in FRAMES.items()}
    frames = {k: {} for k in FRAMES}
    frames["holdTrackLight"] = {}
    for row in entries:
        if row["ext"] == "png" and row["path"].startswith(("03 ", "12 ")):
            # This single repeating tile lives outside the animation atlas.
            if re.fullmatch(r"Hold_Line_Light_(?:[\da-f]{8}_\d+x\d+|[^/]+_-?\d+)\.png", Path(row["path"]).name, re.I):
                frames["holdTrackLight"][0] = row["id"]
                continue
            match = re.match(r"(.+?)_(\d{5})(?:_|\.|$)", Path(row["path"]).name)
            if match and (key := lookup.get(match[1].lower())):
                number = int(match[2])
                if key == "goldJudgment" and row["path"].startswith("12 "):
                    frames[key].setdefault(number, row["id"])
                else:
                    frames[key][number] = row["id"]
    return {key: [seq[n] for n in sorted(seq)] for key, seq in frames.items()}


def pack_marks(entries):
    marks = {}
    for row in entries:
        if row["ext"] != "png" or not row["path"].startswith("03 "):
            continue
        match = re.fullmatch(r"([a-z0-9]+[0-9]{3})(_s)?_[\da-f]{8}_128x128\.png",
                             Path(row["path"]).name.lower())
        if match:
            if match[2]:
                marks.setdefault(match[1], row["id"])
            else:
                marks[match[1]] = row["id"]
    return marks


def write_atomic(path: Path, text: str):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def export_bundle(path, targets, output):
    import UnityPy

    export_objects(UnityPy.load(str(path)).objects, targets, output)


def export_objects(objects, targets, output, flags=None):
    for obj in objects:
        if obj.type.name != "TextAsset":
            continue
        asset = obj.read()
        name = asset.m_Name.lower()
        if name not in targets:
            continue
        raw = asset.m_Script.lstrip("\ufeff")
        data = json.loads(raw)
        if not (data.get("time_base", 0) > 0 and data.get("page_list")
                and data.get("tempo_list") and isinstance(data.get("note_list"), list)):
            raise ValueError(f"Invalid chart {name}")
        write_atomic(output / (name + ".json"), raw)
        if flags is not None:
            flags[name] = special_chart(data)


def chart_key(row):
    song = row["song_id"].removeprefix("song/").lower()
    diff = row["difficulty"]
    if re.fullmatch(r"[a-z0-9_]+", song) and diff in DIFFICULTIES:
        return song, f"{song}_{DIFFICULTIES.index(diff)}"


def add_story_charts(index, entries, text, output):
    """Story bundles carry their own score, outside the shop difficulty table."""
    added = 0
    for track in entries:
        if track["ext"] != "flac":
            continue
        match = re.fullmatch(r"songdata_([a-z0-9_]+)\.ab", track.get("src", "").lower())
        if not match:
            continue
        song = match[1]
        if song in index["songs"]:
            continue
        key = song + "_0"
        folder = text / ("songdata_" + song)
        if not folder.is_dir():
            continue
        source = next((p for p in folder.iterdir() if p.name.lower() == key and p.is_file()), None)
        if not source:
            continue
        try:
            raw = source.read_text("utf-8-sig")
            data = json.loads(raw)
            if not (isinstance(data, dict) and data.get("time_base", 0) > 0 and data.get("page_list")
                    and data.get("tempo_list") and isinstance(data.get("note_list"), list) and data["note_list"]):
                continue
            special = special_chart(data)
        except (ValueError, TypeError, KeyError, AttributeError):
            continue
        write_atomic(output / (key + ".json"), raw)
        label = "Boss" if "bossstage" in song else "Story"
        index["songs"][song] = [dict(key=key, difficulty=label, level="", track=track["id"], special=special)]
        added += 1
    index["storyChartsIndexed"] = True
    return added


def upgrade_story_charts(root):
    # Only augment the cached catalog. Rebuilding from cleaned bundles would
    # discard regular charts and the UI animation bindings.
    cache = root / "build/library"
    path = cache / "charts/index.json"
    text = root / "cytus2_work/text"
    if not path.is_file() or not text.is_dir():
        return
    index = json.loads(path.read_bytes())
    if index.get("storyChartsIndexed"):
        return
    entries = json.loads((cache / "index.json").read_bytes())
    added = add_story_charts(index, entries, text, path.parent)
    write_atomic(path, json.dumps(index, ensure_ascii=False, separators=(",", ":")))
    print(f"补充了 {added} 份 Boss 和剧情谱面。")


def build_charts(sources: dict, rows: list, entries: list, output: Path, animations=None, flags=None, text=None):
    flags = flags or {}
    output.mkdir(parents=True, exist_ok=True)
    tracks = {Path(f["path"]).stem.split(" - ")[0].lower(): f["id"]
              for f in entries if f["ext"] == "flac"}
    groups = {}
    missing = []
    charts = {}
    for row in rows:
        pair = chart_key(row)
        if not pair:
            missing.append([row["id"], "unknown song or difficulty"])
            continue
        song, key = pair
        diff = row["difficulty"]
        track = tracks.get((row.get("music_id") or song).lower())
        groups.setdefault(song, {})[key] = (diff, row["level"], track)
    for song, targets in progress(groups.items(), "建立谱面索引"):
        path = sources.get(f"songdata_{song}.ab")
        if not path:
            missing.extend([key, "bundle"] for key in targets)
            continue
        stamp = path.stat().st_mtime_ns
        if any(not (output / f"{key}.json").exists() or
               (output / f"{key}.json").stat().st_mtime_ns < stamp for key in targets):
            try:
                export_bundle(path, targets, output)
            except Exception as exc:
                print(f"{song}: {exc}")
        for key, (diff, level, track) in targets.items():
            dest = output / f"{key}.json"
            if not dest.exists() or dest.stat().st_mtime_ns < stamp or track is None:
                missing.append([key, "recording" if track is None else "chart"])
                continue
            special = flags[key] if key in flags else special_chart(json.loads(dest.read_bytes()))
            charts.setdefault(song, []).append(dict(key=key, difficulty=diff, level=level,
                                                    track=track, special=special))
    for items in charts.values():
        items.sort(key=lambda item: DIFFICULTIES.index(item["difficulty"]))
    index = {"songs": charts, "frames": sprite_frames(entries), "marks": pack_marks(entries), "missing": missing}
    if animations is not None:
        index["clips"], index["pivots"] = animations
    if text is not None:
        add_story_charts(index, entries, text, output)
    write_atomic(output / "index.json", json.dumps(index, ensure_ascii=False, separators=(",", ":")))
    return index


def main(flags=None):
    sources = dict(bundles(WORK / "ab")) | dict(bundles(WORK / "media_bundles")) | dict(bundles(EXTRA))
    with (ROOT / "build/db/chart.jsonl").open(encoding="utf-8") as f:
        rows = list(map(json.loads, f))
    entries = json.loads((CACHE / "index.json").read_text("utf-8"))
    archives = sorted(category(LIBRARY, "13 Unity 对象数据").glob("*.zip"))
    animations = ({}, {})
    if archives:
        try:
            animations = read_animations(
                archives[0], (WORK / "uidata", WORK / "ab", WORK / "media_bundles"), entries
            )
        except (BadZipFile, OSError) as exc:
            print(f"Animation archive unavailable: {exc}")
    index = build_charts(sources, rows, entries, CACHE / "charts", animations, flags, WORK / "text")
    reasons = Counter(reason for _, reason in index["missing"])
    print(f"{len(index['songs'])} songs, {len(rows)-len(index['missing'])}/{len(rows)} charts. "
          f"{len(animations[0])} local sprite clips. Missing by reason: {dict(reasons)}")


if __name__ == "__main__":
    main()
