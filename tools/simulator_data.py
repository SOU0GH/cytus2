"""Export the gameplay HUD animations, scene layout and tuning constants.

The simulator restores the in-game presentation from local game data.  The
chart pipeline (``chart_library.py``) only knows the handful of note clips it
draws, so this script dumps everything else that the HUD needs:

* every AnimationClip in the object archive: sprite swaps (PPtr curves) as
  ``[time, sprite]`` frames and float curves (alpha, scale, anchored position)
  as ``[time, value]`` keys decoded from the streamed clip data;
* the gameplay scene hierarchy (``level5`` .. ``level20``) with rects, sprite
  references, renderer settings and text;
* tuning constants pulled from ``dump.cs`` (Combo, BoundaryLinesView, ...).

Outputs live in ``build/library/ui/``:

    animations.json   name -> [clip variants]
    scene.json        scene name -> flat node list (pre-order, with paths)
    constants.json    class name -> {constant: value}

Run from the repository root::

    .venv\\Scripts\\python.exe tools/simulator_data.py
"""

from __future__ import annotations

import json
import math
import re
import struct
import sys
from collections import defaultdict
from functools import lru_cache
from pathlib import Path
from zipfile import ZipFile

from setup_progress import progress
from library_layout import LIBRARY, ROOT, category

CACHE = ROOT / "build" / "library"
WORK = ROOT / "cytus2_work"
UIDATA = WORK / "uidata"
SCENES = category(LIBRARY, "09 其他原始数据") / "assets" / "bin" / "Data"
DUMP = WORK / "il2cppdumper" / "dump.cs"
OUTPUT = CACHE / "ui"

# Unity class IDs that appear as animation binding targets.
CLASS_NAMES = {
    4: "Transform",
    23: "MeshRenderer",
    33: "MeshFilter",
    95: "Animator",
    114: "MonoBehaviour",
    212: "SpriteRenderer",
    222: "CanvasRenderer",
    224: "RectTransform",
}

# CRC32 of serialized property names, used for m_ClipBindingConstant.genericBindings[].attribute.
ATTRIBUTE_NAMES = {
    2015549526: "m_Sprite",
    304273561: "m_Color.a",
    538195251: "m_AnchoredPosition.y",
    1460864421: "m_AnchoredPosition.x",
}


def float_word(value: int) -> float:
    return struct.unpack("<f", struct.pack("<I", value & 0xFFFFFFFF))[0]


def round6(value: float) -> float:
    return round(value, 6)


def parse_streamed(data: list[int]) -> list[tuple[float, list[tuple[int, list[float]]]]]:
    """Decode Unity's streamed clip data into ``(time, [(curve, coeff[4])])``."""
    frames = []
    pos = 0
    while pos + 1 < len(data):
        time = float_word(data[pos])
        count = data[pos + 1]
        pos += 2
        if count > 4096 or pos + 5 * count > len(data):
            break
        keys = []
        for _ in range(count):
            index = data[pos]
            coeff = [float_word(v) for v in data[pos + 1:pos + 5]]
            pos += 5
            keys.append((index, coeff))
        frames.append((time, keys))
    return frames


def library_lookup():
    """Return (atlas: (source, pathId) -> id, textures: name -> id)."""
    atlas, textures = {}, {}
    index = CACHE / "index.json"
    if not index.is_file():
        return atlas, textures
    for entry in json.loads(index.read_text("utf-8")):
        if entry["ext"] != "png":
            continue
        path = Path(entry["path"])
        if entry["path"].startswith("12 "):
            match = re.search(r"_(-?\d+)$", path.stem)
            if match:
                atlas[(path.parent.name.lower(), int(match[1]))] = entry["id"]
        elif entry["path"].startswith("03 "):
            # ``name_<hash8>_WxH.png`` or ``name_sharedas_WxH.png``.
            name = re.sub(r"(_[0-9a-z]{6,8})?_\d+x\d+$", "", path.stem)
            # New exports append the source bundle name and Unity path ID.
            name = re.sub(rf"_{re.escape(path.parent.name[:24])}_-?\d+$", "", name, flags=re.I)
            textures.setdefault(name.lower(), entry["id"])
            textures.setdefault(path.stem.lower(), entry["id"])
    return atlas, textures


@lru_cache(maxsize=16)
def staged_objects(source: str):
    """Load one staged file from cytus2_work/uidata (or the raw assets folder)."""
    import UnityPy

    for root in (UIDATA, SCENES):
        candidate = root / source
        if candidate.is_file():
            return {item.path_id: item for item in UnityPy.load(str(candidate)).objects}
    return {}


@lru_cache(maxsize=None)
def externals(source: str) -> tuple[str, ...]:
    import UnityPy

    for root in (UIDATA, SCENES):
        candidate = root / source
        if candidate.is_file():
            loaded = UnityPy.load(str(candidate))
            return tuple(Path(e.path.replace("\\", "/")).name for e in loaded.file.externals)
    return ()


def curve_meta(binding: dict) -> tuple[int, str, bool]:
    """Number of float curves a generic binding owns, plus a readable attribute."""
    type_id = binding.get("typeID", 0)
    attribute = binding.get("attribute", 0)
    if type_id == 4 and attribute in (1, 3, 4):
        return 3, str(attribute), bool(binding.get("isPPtrCurve"))
    if type_id == 4 and attribute == 2:
        return 4, str(attribute), bool(binding.get("isPPtrCurve"))
    name = ATTRIBUTE_NAMES.get(attribute, f"0x{attribute:08x}")
    return 1, name, bool(binding.get("isPPtrCurve"))


def resolve_pptr(file_id: int, path_id: int, origin: str):
    """Resolve an object pointer that lives inside an AnimationClip's own file."""
    if not path_id:
        return None, ""
    if file_id:
        files = externals(origin)
        if not (0 < file_id <= len(files)):
            return None, ""
        target = files[file_id - 1]
    else:
        target = origin
    return staged_objects(target).get(path_id), target


def clip_variant(clip: dict, source: str, path_id: int, atlas, textures) -> dict | None:
    muscle = clip.get("m_MuscleClip") or {}
    start = float(muscle.get("m_StartTime", 0.0))
    stop = float(muscle.get("m_StopTime", 0.0))
    duration = stop - start
    if not math.isfinite(duration) or duration <= 0:
        return None
    data = (muscle.get("m_Clip") or {}).get("data") or {}
    streamed = (data.get("m_StreamedClip") or {}).get("data") or []
    frames = parse_streamed(streamed)
    constant = clip.get("m_ClipBindingConstant") or {}
    bindings = constant.get("genericBindings") or []
    pptr_map = constant.get("pptrCurveMapping") or []

    channels: dict[int, list[tuple[float, list[float]]]] = defaultdict(list)
    for time, keys in frames:
        if not math.isfinite(time):
            continue
        # The leading -inf frame carries the pose before the first key (t = 0).
        if time < 0:
            time = 0.0
        for index, coeff in keys:
            channels[index].append((time, coeff))

    curve_slots = []
    out_bindings = []
    for binding in bindings:
        count, attribute, pptr = curve_meta(binding)
        type_id = binding.get("typeID", 0)
        out_bindings.append({
            "class": CLASS_NAMES.get(type_id, str(type_id)),
            "typeID": type_id,
            "path": binding.get("path", 0),
            "attribute": attribute,
            "pptr": pptr,
            "customType": binding.get("customType", 0),
            "curves": count,
        })
        for sub in range(count):
            curve_slots.append({"binding": len(out_bindings) - 1, "attribute": attribute,
                                "class": CLASS_NAMES.get(type_id, str(type_id)),
                                "pptr": pptr, "sub": sub})

    variant = {
        "source": source,
        "id": path_id,
        "duration": round6(duration),
        "loop": bool(muscle.get("m_LoopTime")),
        "rate": clip.get("m_SampleRate", 0),
        "bindings": out_bindings,
    }

    pptr_slot = curve_slots[0] if len(curve_slots) == 1 and curve_slots[0]["pptr"] else None
    if pptr_slot is not None:
        # Index of the PPtr curve -> sprite name and local library asset id.
        table = []
        for row in pptr_map:
            obj, origin = resolve_pptr(row.get("m_FileID", 0), row.get("m_PathID", 0), source)
            name, asset = "", None
            if obj is not None and obj.type.name == "Sprite":
                try:
                    name = obj.read().m_Name
                except Exception:
                    name = ""
                pid = row.get("m_PathID", 0)
                asset = atlas.get((Path(origin).stem.lower(), pid))
                if asset is None:
                    asset = atlas.get((Path(origin).name.lower(), pid))
                if asset is None and name:
                    asset = textures.get(name.lower())
            table.append([name, asset])
        seq = {}
        for keys in channels.values():
            for time, coeff in keys:
                slot = round(coeff[3])
                if 0 <= slot < len(table):
                    seq[round6(time)] = [table[slot][0], table[slot][1]]
        if seq:
            variant["frames"] = [[t, pair[0], pair[1]] for t, pair in sorted(seq.items())]
            variant["sprites"] = [row[0] for row in table]
        else:
            variant["curves"] = []
    if "frames" not in variant:
        curves = []
        for index in sorted(channels):
            if index >= len(curve_slots):
                continue
            slot = curve_slots[index]
            if slot["pptr"]:
                continue
            keys = {}
            for t, val in channels[index]:
                if math.isfinite(val[3]):
                    keys[round6(t)] = round(val[3], 5)
            curves.append({"curve": index, "binding": slot["binding"],
                           "attribute": slot["attribute"], "class": slot["class"],
                           "keys": [[t, v] for t, v in sorted(keys.items())]})
        variant["curves"] = curves
        # Constant clips keep their values in m_ConstantClip.data (one per curve).
        flat = (data.get("m_ConstantClip") or {}).get("data") or []
        if curves and len(flat) >= len(curves):
            for item, value in zip(curves, flat):
                if isinstance(value, (int, float)):
                    item["constant"] = round(float(value), 5)
    return variant


def archive_object(zipped: ZipFile, path: str) -> dict:
    """Older archives contain JSON. New archives reference staged Unity objects by ID."""
    if path.endswith(".json"):
        return json.loads(zipped.read(path))
    kind, source, tail = path.split("/")
    if not re.fullmatch(r"[\w.-]+", source) or not re.fullmatch(r"-?\d+\.bin", tail):
        return {}
    obj = staged_objects(source).get(int(Path(tail).stem))
    if obj is None or obj.type.name != kind:
        return {}
    try:
        return obj.read_typetree()
    except Exception as exc:
        print(f"Skipping {path}: {exc}", file=sys.stderr)
        return {}


def export_animations(archive: Path, atlas, textures) -> dict:
    clips: dict[str, list[dict]] = defaultdict(list)
    with ZipFile(archive) as zipped:
        for path in progress(zipped.namelist(), "解析动画"):
            if not path.startswith("AnimationClip/") or not path.endswith((".json", ".bin")):
                continue
            parts = path.split("/")
            if len(parts) != 3:
                continue
            try:
                clip = archive_object(zipped, path)
            except ValueError:
                continue
            name = clip.get("m_Name") or ""
            if not name:
                continue
            source, tail = parts[1], parts[2]
            try:
                variant = clip_variant(clip, source, int(Path(tail).stem), atlas, textures)
            except Exception:
                variant = None
            if variant:
                clips[name].append(variant)
    for variants in clips.values():
        variants.sort(key=lambda v: (v["source"], v["id"]))
    return {"clips": {k: clips[k] for k in sorted(clips)}}


def color_hex(color: dict | None) -> str | None:
    if not color:
        return None
    rgba = color.get("rgba")
    if isinstance(rgba, int):
        return "#{:08x}".format(rgba)
    r, g, b, a = (color.get(k, 1.0) for k in ("r", "g", "b", "a"))
    return "#{:02x}{:02x}{:02x}{:02x}".format(*(max(0, min(255, round(v * 255))) for v in (r, g, b, a)))


def sprite_info(pointer: dict, origin: str, atlas, textures):
    file_id = pointer.get("m_FileID", 0)
    path_id = pointer.get("m_PathID", 0)
    if not path_id:
        return None
    files = externals(origin)
    if file_id == 0:
        target = origin
    elif 0 < file_id <= len(files):
        target = files[file_id - 1]
    else:
        return None
    obj = staged_objects(target).get(path_id)
    if obj is None or obj.type.name != "Sprite":
        return None
    try:
        sprite = obj.read()
    except Exception:
        return None
    texture = ""
    try:
        if sprite.m_RD.texture and sprite.m_RD.texture.read() is not None:
            texture = sprite.m_RD.texture.read().m_Name
    except Exception:
        texture = ""
    asset = atlas.get((Path(target).stem.lower(), path_id)) or atlas.get((Path(target).name.lower(), path_id))
    if asset is None and texture:
        asset = textures.get(texture.lower())
    return {
        "name": sprite.m_Name,
        "w": round(float(sprite.m_Rect.width), 3),
        "h": round(float(sprite.m_Rect.height), 3),
        "pivot": [round(float(sprite.m_Pivot.x), 4), round(float(sprite.m_Pivot.y), 4)],
        "texture": texture,
        "file": target,
        "pathId": path_id,
        "asset": asset,
    }


def dump_scene(scene: Path, atlas, textures) -> dict:
    import UnityPy

    loaded = UnityPy.load(str(scene))
    objects = list(loaded.objects)
    by_id = {o.path_id: o for o in objects}

    def typetree(obj):
        try:
            return obj.read_typetree()
        except Exception:
            return None

    game_objects = {o.path_id: typetree(o) for o in objects if o.type.name == "GameObject"}
    transforms = {o.path_id: typetree(o) for o in objects if o.type.name in ("Transform", "RectTransform")}
    origin = scene.name
    nodes, roots = [], []

    def visit(transform_id: int, parent_path: str):
        tr = transforms.get(transform_id)
        if not tr:
            return
        go_id = tr.get("m_GameObject", {}).get("m_PathID", 0)
        go = game_objects.get(go_id) or {}
        name = go.get("m_Name", "")
        path = f"{parent_path}/{name}" if parent_path else name
        index = len(nodes)
        nodes.append(None)
        comps = []
        entry = {
            "name": name,
            "path": path,
            "active": bool(go.get("m_IsActive", True)),
        }
        if "m_AnchorMin" in tr:
            entry["rect"] = {
                "anchorMin": [tr["m_AnchorMin"]["x"], tr["m_AnchorMin"]["y"]],
                "anchorMax": [tr["m_AnchorMax"]["x"], tr["m_AnchorMax"]["y"]],
                "position": [tr["m_AnchoredPosition"]["x"], tr["m_AnchoredPosition"]["y"]],
                "size": [tr["m_SizeDelta"]["x"], tr["m_SizeDelta"]["y"]],
                "pivot": [tr["m_Pivot"]["x"], tr["m_Pivot"]["y"]],
                "scale": [tr["m_LocalScale"]["x"], tr["m_LocalScale"]["y"], tr["m_LocalScale"]["z"]],
                "rotation": [tr["m_LocalRotation"]["x"], tr["m_LocalRotation"]["y"],
                             tr["m_LocalRotation"]["z"], tr["m_LocalRotation"]["w"]],
            }
        else:
            entry["rect"] = {
                "position": [tr["m_LocalPosition"]["x"], tr["m_LocalPosition"]["y"], tr["m_LocalPosition"]["z"]],
                "scale": [tr["m_LocalScale"]["x"], tr["m_LocalScale"]["y"], tr["m_LocalScale"]["z"]],
                "rotation": [tr["m_LocalRotation"]["x"], tr["m_LocalRotation"]["y"],
                             tr["m_LocalRotation"]["z"], tr["m_LocalRotation"]["w"]],
            }
        for comp in go.get("m_Component", []):
            comp_id = comp.get("component", {}).get("m_PathID", 0)
            obj = by_id.get(comp_id)
            if obj is None:
                continue
            kind = obj.type.name
            if kind in ("Transform", "RectTransform"):
                continue
            comps.append(kind)
            if kind == "SpriteRenderer":
                sr = typetree(obj) or {}
                sprite = sprite_info(sr.get("m_Sprite") or {}, origin, atlas, textures)
                entry["sprite"] = sprite
                entry["renderer"] = {
                    "enabled": bool(sr.get("m_Enabled", True)),
                    "size": [sr.get("m_Size", {}).get("x", 0), sr.get("m_Size", {}).get("y", 0)],
                    "color": color_hex(sr.get("m_Color")),
                    "drawMode": sr.get("m_DrawMode", 0),
                    "sortingOrder": sr.get("m_SortingOrder", 0),
                    "flip": [bool(sr.get("m_FlipX", False)), bool(sr.get("m_FlipY", False))],
                    "material": (sr.get("m_Materials") or [{}])[0].get("m_PathID", 0),
                }
            elif kind == "TextMesh":
                tm = typetree(obj) or {}
                entry["text"] = {
                    "value": tm.get("m_Text", ""),
                    "fontSize": tm.get("m_FontSize", 0),
                    "characterSize": tm.get("m_CharacterSize", 0),
                    "anchor": tm.get("m_Anchor", 0),
                    "alignment": tm.get("m_Alignment", 0),
                    "color": color_hex(tm.get("m_Color")),
                }
            elif kind == "CanvasGroup":
                cg = typetree(obj) or {}
                entry["canvasGroup"] = {
                    "alpha": cg.get("m_Alpha", 1.0),
                    "interactable": bool(cg.get("m_Interactable", True)),
                    "blocksRaycasts": bool(cg.get("m_BlocksRaycasts", True)),
                }
            elif kind == "Animator":
                an = typetree(obj) or {}
                entry["animator"] = {
                    "enabled": bool(an.get("m_Enabled", True)),
                    "controller": (an.get("m_Controller") or {}).get("m_PathID", 0),
                }
            elif kind == "LineRenderer":
                lr = typetree(obj) or {}
                entry["lineRenderer"] = {
                    "width": lr.get("m_WidthMultiplier", 0),
                    "positions": len(lr.get("m_Positions") or []),
                }
            else:
                entry.setdefault("scripts", 0)
                if kind == "MonoBehaviour":
                    entry["scripts"] = entry.get("scripts", 0) + 1
        entry["components"] = [c for c in comps if c not in ("CanvasRenderer",)]
        entry["parent"] = index  # replaced below with parent index
        nodes[index] = entry
        return index, path

    def walk(transform_id: int, parent_index: int, parent_path: str):
        tr = transforms.get(transform_id)
        if not tr:
            return
        result = visit(transform_id, parent_path)
        if result is None:
            return
        index, path = result
        nodes[index]["parent"] = parent_index
        nodes[index]["children"] = len(tr.get("m_Children") or [])
        for child in tr.get("m_Children") or []:
            walk(child.get("m_PathID", 0), index, path)

    for transform_id, tr in transforms.items():
        if tr.get("m_Father", {}).get("m_PathID", 0) == 0:
            roots.append(transform_id)
    for root in roots:
        walk(root, -1, "")

    return {
        "name": origin,
        "nodes": nodes,
        "materials": scene_materials(scene, atlas),
    }


def scene_materials(scene: Path, atlas) -> dict:
    """Read material tiling from the file that owns the scene's SpriteRenderers."""
    import UnityPy

    loaded = UnityPy.load(str(scene))
    files = [Path(e.path.replace("\\", "/")).name for e in loaded.file.externals]
    found = {}
    for name in files:
        objects = staged_objects(name)
        for obj in objects.values():
            if obj.type.name != "Material":
                continue
            try:
                material = obj.read()
            except Exception:
                continue
            if material.m_Name not in {"BoudaryLine", "comboFX"}:
                continue
            props = material.m_SavedProperties
            tex_envs = {}
            try:
                for key, env in props.m_TexEnvs:
                    tex = ""
                    try:
                        tex = env.m_Texture.read().m_Name if env.m_Texture else ""
                    except Exception:
                        tex = ""
                    tex_envs[key] = {
                        "scale": [round(env.m_Scale.x, 5), round(env.m_Scale.y, 5)],
                        "offset": [round(env.m_Offset.x, 5), round(env.m_Offset.y, 5)],
                        "texture": tex,
                        "asset": atlas.get((Path(name).stem.lower(), env.m_Texture.m_PathID))
                        if env.m_Texture else None,
                    }
            except Exception:
                pass
            floats = {}
            try:
                floats = {k: round(v, 5) for k, v in props.m_Floats}
            except Exception:
                pass
            colors = {}
            try:
                colors = {k: color_hex({"r": v.r, "g": v.g, "b": v.b, "a": v.a}) for k, v in props.m_Colors}
            except Exception:
                pass
            found[material.m_Name] = {
                "file": name,
                "pathId": obj.path_id,
                "textures": tex_envs,
                "floats": floats,
                "colors": colors,
            }
    return found


GAMEPLAY_CLASSES = re.compile(
    r"^(Combo|ComboFX|BoundaryLinesView|ScoreView|AudioSpectrum|GamePlayUI|DifficultyLabel|"
    r"ScanLineView|ScanLine|ReadyGo|SpeedChangeText|ProgressBarView|SongNameView|"
    r"CharacterIconView|NoteView|HoldNote|LongHold|JudgeEffectView|Cytus2PlayerView|"
    r"TransitionView|TouchView|PauseButtonView)$"
)
CONSTANT = re.compile(r"^\s*(?:private|public|internal|protected)?\s*const\s+([\w.<>\[\]]+)\s+(\w+)\s*=\s*([^;]+);")


def export_constants(path: Path) -> dict:
    if not path.is_file():
        return {}
    classes: dict[str, dict[str, str]] = {}
    namespace = ""
    current = None
    for line in path.open(encoding="utf-8", errors="replace"):
        if line.startswith("// Namespace: "):
            namespace = line.split(": ", 1)[1].strip()
            continue
        if line.startswith("public class "):
            name = line.split()[2]
            current = name if GAMEPLAY_CLASSES.match(name) and namespace.startswith("Rayark.Cytus2") else None
            if current:
                classes.setdefault(current, {})
            continue
        if line.startswith("}"):
            current = None
            continue
        if current:
            match = CONSTANT.match(line)
            if match:
                value = match.group(3).strip()
                if value.startswith('"') and value.endswith('"'):
                    value = value[1:-1]
                classes[current][match.group(2)] = value
    return {name: values for name, values in sorted(classes.items()) if values}


def gameplay_scenes(archive: Path) -> list[str]:
    """Scene files whose hierarchy carries the gameplay HUD."""
    found = set()
    with ZipFile(archive) as zipped:
        for path in zipped.namelist():
            if not path.startswith("GameObject/") or not path.endswith((".json", ".bin")):
                continue
            parts = path.split("/")
            if len(parts) != 3 or not re.fullmatch(r"level\d+", parts[1]):
                continue
            if parts[1] in found:
                continue
            try:
                data = archive_object(zipped, path)
            except ValueError:
                continue
            if data.get("m_Name") in ("BoundaryLines", "Combo"):
                found.add(parts[1])
    return sorted(found, key=lambda name: int(re.sub(r"\D", "", name) or 0))


def main() -> int:
    archive = next(iter(sorted(category(LIBRARY, "13 Unity 对象数据").glob("*.zip"))), None)
    if archive is None:
        print("object archive missing", file=sys.stderr)
        return 1
    OUTPUT.mkdir(parents=True, exist_ok=True)
    atlas, textures = library_lookup()

    animations = export_animations(archive, atlas, textures)
    with (OUTPUT / "animations.json").open("w", encoding="utf-8") as handle:
        json.dump(animations, handle, ensure_ascii=False, separators=(",", ":"))
    total = sum(len(v) for v in animations["clips"].values())
    with_frames = sum(1 for v in animations["clips"].values() for c in v if "frames" in c)
    with_curves = sum(1 for v in animations["clips"].values() for c in v if c.get("curves"))
    print(f"animations: {len(animations['clips'])} names, {total} clips "
          f"({with_frames} sprite, {with_curves} curve)")

    scenes = {}
    for name in progress(gameplay_scenes(archive), "解析演出场景"):
        scene_path = UIDATA / name
        if not scene_path.is_file():
            scene_path = SCENES / name
        if not scene_path.is_file():
            continue
        try:
            scenes[name] = dump_scene(scene_path, atlas, textures)
        except Exception as exc:  # a broken scene must not hide the others
            print(f"scene {name}: {exc}", file=sys.stderr)
            continue
    with (OUTPUT / "scene.json").open("w", encoding="utf-8") as handle:
        json.dump({"scenes": scenes}, handle, ensure_ascii=False, separators=(",", ":"))
    print("scenes: " + ", ".join(f"{k} ({len(v['nodes'])} nodes)" for k, v in scenes.items()))

    constants = export_constants(DUMP)
    with (OUTPUT / "constants.json").open("w", encoding="utf-8") as handle:
        json.dump(constants, handle, ensure_ascii=False, separators=(",", ":"))
    print(f"constants: {len(constants)} classes, "
          f"{sum(len(v) for v in constants.values())} values")

    for path in sorted(OUTPUT.glob("*.json")):
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
