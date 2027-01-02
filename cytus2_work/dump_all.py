"""Extract text from independent Unity bundles, preserving manifest order."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from export_pool import ordered


def extract(path):
    import UnityPy
    try:
        env = UnityPy.load(str(path))
    except Exception as exc:
        print("FAIL", path.name, exc)
        return None
    items = []
    for obj in env.objects:
        if obj.type.name != "TextAsset":
            continue
        data = obj.read_typetree()
        name = data.get("m_Name") or str(obj.path_id)
        script = data.get("m_Script")
        raw = (script.encode("utf-8", "surrogateescape") if isinstance(script, str)
               else bytes(script or b""))
        safe = "".join(c if c.isalnum() or c in "-_." else "_" for c in name)
        folder = Path("text") / path.stem
        folder.mkdir(parents=True, exist_ok=True)
        (folder / safe).write_bytes(raw)
        items.append([name, len(raw)])
    return path.name, items


if __name__ == "__main__":
    Path("text").mkdir(exist_ok=True)
    paths = sorted(Path("ab").glob("*.ab"), key=lambda path: path.name)
    manifest = dict(item for item in ordered(extract, paths, 512, processes=True) if item is not None)
    temp = Path("text_manifest.json.tmp")
    temp.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), "utf-8")
    temp.replace("text_manifest.json")
    print("bundles", len(manifest), "textassets", sum(map(len, manifest.values())))
