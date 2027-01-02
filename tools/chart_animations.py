"""Index the sprite keys and pivots of local note animations for the chart viewer."""

from collections import defaultdict
from functools import lru_cache
import json
import math
from pathlib import Path
import re
import struct
from zipfile import ZipFile

# These slots describe display phases. A note can draw multiple slots together.
# Prefix checks distinguish similarly named clips from different local themes.
CLIPS = {
    "click": ("note_enter", "Note-Click-Enter-Textures-Click_in"),
    "clickIdle": ("note_idle", "Note-Click-Enter-Textures-Click_in"),
    "drag": ("drag_enter", "Note-Drag-Enter-Textures-Drag_in"),
    "child": ("dragchild_enter", "Note-DragChild-Textures-DragChild_in"),
    "flick": ("flick_enter", "Note-Flick-Enter-Textures-Flick_in"),
    "hold": ("NoteAllEnter", "Note-Hold-Enter-Textures-Hold_Note-Hold_in"),
    "holdIdle": ("NoteIdle", "Note-Hold-Enter-Textures-Hold_Note-Hold_in"),
    "long": ("NoteAllEnter", "Note-LongHold-Enter-Textures-LongHold_in-LongHold_in"),
    "longIdle": ("NoteIdle", "Note-LongHold-Enter-Textures-LongHold_in-LongHold_in"),
    "holdButton": ("NoteHold", "Note-Hold-Holding-Textures-Hold_Button_in-Hold_Button_in"),
    "longButton": ("NoteHold", "Note-LongHold-Holding-Textures-LongHold_Button_in-LongHold_Button_in"),
    "holdBack": ("BackHold", "Note-Hold-Holding-Textures-Hold_Back-Hold_Back"),
    "holdBackLoop": ("BackHoldRepeat", "Note-Hold-Holding-Textures-Hold_Back-Hold_Back"),
    "longBack": ("BackHold", "Note-LongHold-Holding-Textures-LongHold_Back_in-LongHold_Back_in"),
    "longBackLoop": ("BackHoldRepeat", "Note-LongHold-Holding-Textures-LongHold_Back_loop-LongHold_Back_loop"),
    "dragLight": ("drag_light_normal", "drag_light_"),
    "fire": ("FireHold", "Note-Hold-Holding-Textures-Hold_Fire-Hold_Fire"),
    "longFire": ("FireHold", "Note-LongHold-Holding-Textures-LongHold_Fire-LongHold_Fire"),
    "bloom": ("click_bloom", "Note-Click-Bloom-Textures-Click_Boom"),
    "dragBloom": ("drag_bloom", "Note-Drag-Bloom-Textures-Drag_Boom"),
    "holdBloom": ("hold_bloom", "Note-Hold-Bloom-Textures-Hold_Boom"),
    "longBloom": ("long_hold_bloom", "Note-LongHold-Bloom-Textures-LongHold_Boom"),
    "flickBloom": ("flick_bloom", "Note-Flick-Bloom-Textures-Flick_BoomR"),
    "perfect": ("perfect_gold", "Perfect-Gold Word Sequence-Perfect Gold"),
}


def float_word(value):
    return struct.unpack("<f", struct.pack("<I", value))[0]


def sprite_keys(clip, ids):
    """Read the packed time and sprite index from a one-renderer clip."""
    muscle = clip["m_MuscleClip"]
    start = muscle["m_StartTime"]
    duration = muscle["m_StopTime"] - start
    if not math.isfinite(duration) or duration <= 0 or duration > 10:
        return None
    streamed = muscle["m_Clip"]["data"]["m_StreamedClip"]["data"]
    frames = {}
    cursor = 0
    while cursor + 1 < len(streamed):
        time = float_word(streamed[cursor])
        count = streamed[cursor + 1]
        cursor += 2
        if cursor + 5 * count > len(streamed):
            return None
        for _ in range(count):
            index, _, _, _, key = streamed[cursor:cursor + 5]
            cursor += 5
            sprite = float_word(key)
            if index == 0 and time <= start + duration and math.isfinite(sprite):
                slot = round(sprite)
                if 0 <= slot < len(ids):
                    frames[round(max(0, time - start), 6)] = ids[slot]
    if not frames or not any(value is not None for value in frames.values()):
        return None
    return {"duration": round(duration, 6), "loop": bool(muscle["m_LoopTime"]),
            "frames": sorted(frames.items())}


def read_animations(archive, roots, entries):
    """Resolve the existing game clips to IDs in the local asset index."""
    if not archive.is_file():
        return {}, {}
    import UnityPy

    indexed_sprites = {}
    textures = {}
    for entry in entries:
        if entry["ext"] != "png":
            continue
        path = Path(entry["path"])
        if entry["path"].startswith("12 "):
            match = re.search(r"_(-?\d+)$", path.stem)
            if match:
                indexed_sprites[(path.parent.name.lower(), int(match[1]))] = entry["id"]
        elif entry["path"].startswith("03 "):
            name = re.sub(r"_[0-9a-f]{8}_\d+x\d+$", "", path.stem)
            textures.setdefault(name.lower(), entry["id"])

    @lru_cache(maxsize=12)
    def objects(source):
        for root in roots:
            candidate = root / source
            if candidate.is_file():
                return {item.path_id: item for item in UnityPy.load(str(candidate)).objects}
        return {}

    aliases = defaultdict(list)
    for slot, (name, prefix) in CLIPS.items():
        aliases[name.lower()].append((slot, prefix.lower()))
    clips, pivots = {}, {}
    with ZipFile(archive) as zipped:
        for path in zipped.namelist():
            if not path.startswith("AnimationClip/"):
                continue
            _, source, tail = path.split("/", 2)
            if not re.fullmatch(r"[\w.-]+", source) or not re.fullmatch(r"-?\d+\.(?:bin|json)", tail):
                continue
            try:
                if tail.endswith(".json"):
                    clip = json.loads(zipped.read(path))
                    name = clip["m_Name"]
                else:
                    with zipped.open(path) as entry:
                        name = entry.read(min(128, int.from_bytes(entry.read(4), "little"))).decode()
                    clip = None
                if name.lower() not in aliases:
                    continue
                reader = objects(source).get(int(Path(tail).stem))
                if reader is None:
                    continue
                clip = clip or reader.read_typetree()
                bindings = clip["m_ClipBindingConstant"]
                if not bindings["pptrCurveMapping"]:
                    continue
                files = reader.assets_file.externals
                frames = []
                for p in bindings["pptrCurveMapping"]:
                    fid, pid = p["m_FileID"], p["m_PathID"]
                    origin = Path(files[fid - 1].path.replace("\\", "/")).name if fid else source
                    obj = objects(origin).get(pid) if pid else None
                    if obj is None or obj.type.name != "Sprite":
                        frames.append(("", None))
                        continue
                    sprite = obj.read()
                    asset = indexed_sprites.get((origin.lower(), pid))
                    if asset is None:
                        asset = indexed_sprites.get((Path(origin).stem.lower(), pid))
                    if asset is None:
                        asset = textures.get(sprite.m_Name.lower())
                    frames.append((sprite.m_Name.lower(), asset))
                    if asset is not None and asset not in pivots:
                        offset = sprite.m_RD.textureRectOffset
                        pivots[asset] = [round(sprite.m_Rect.width * sprite.m_Pivot.x - offset.x, 3),
                                         round(sprite.m_Rect.height * sprite.m_Pivot.y - offset.y, 3)]
                for slot, prefix in aliases[name.lower()]:
                    if sum(n.startswith(prefix) and i is not None for n, i in frames) < max(1, len(frames) * .65):
                        continue
                    data = sprite_keys(clip, [i for _, i in frames])
                    if data and (slot not in clips or len(data["frames"]) > len(clips[slot]["frames"])):
                        clips[slot] = data
            except (KeyError, ValueError, TypeError, IndexError, OSError, AttributeError):
                # A missing optional clip falls back to the available sprites.
                continue
    used = {i for clip in clips.values() for _, i in clip["frames"]}
    return clips, {i: point for i, point in pivots.items() if i in used}
