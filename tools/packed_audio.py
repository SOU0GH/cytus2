"""Lossless, self-contained storage for Unity AudioClips and lazy FLAC/WAV export."""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def raw_clip(clip, apk=None):
    """Read exactly the bytes passed to FMOD by UnityPy, before PCM expansion."""
    if clip.m_AudioData:
        return bytes(clip.m_AudioData)
    from UnityPy.helpers.ResourceReader import get_resource_data

    resource = clip.m_Resource
    try:
        return get_resource_data(resource.m_Source, clip.object_reader.assets_file,
                                 resource.m_Offset, resource.m_Size)
    except FileNotFoundError:
        if apk is None:
            raise
        # Some legacy exports staged the .assets files but not their .resource streams.
        with apk.open("assets/bin/Data/" + Path(resource.m_Source).name) as stream:
            stream.seek(resource.m_Offset)
            return stream.read(resource.m_Size)


def supported(data):
    # Other containers and multi-subsound banks use the existing file export.
    return data[:4] == b"FSB5" and int.from_bytes(data[8:12], "little") == 1


def info_for(clip, title="", artist=""):
    return dict(name=clip.m_Name, channels=clip.m_Channels or 2, rate=clip.m_Frequency or 44100,
                seconds=round(clip.m_Length, 3), title=title or clip.m_Name, artist=artist)


def pack(target, data, info):
    if not supported(data):
        raise ValueError("Unsupported audio bank")
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as tmp:
        temp = Path(tmp) / "bank.zip"
        with ZipFile(temp, "w") as z:
            z.writestr("clip.fsb", data)
            z.writestr("audio.json", json.dumps(info, ensure_ascii=False))
        with ZipFile(temp) as z:
            if z.testzip():
                raise ValueError("Audio archive verification failed")
        temp.replace(target)


def metadata(path):
    with ZipFile(path) as z:
        return json.loads(z.read("audio.json"))


def encode(wav, target, info):
    if target.suffix == ".wav":
        target.write_bytes(wav)
    elif target.suffix == ".flac":
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", "pipe:0",
                        "-c:a", "flac", "-compression_level", "2", "-metadata",
                        "title=" + info["title"], "-metadata", "artist=" + info["artist"],
                        str(target)], input=wav, check=True)
    else:
        raise ValueError("Unsupported output format")


def render(path, target):
    import fmod_toolkit

    with ZipFile(path) as z:
        info = json.loads(z.read("audio.json"))
        data = z.read("clip.fsb")
    if not supported(data):
        raise ValueError("Unsupported audio bank")
    wav, = fmod_toolkit.raw_to_wav(data, info["name"], info["channels"], info["rate"]).values()
    with TemporaryDirectory(dir=target.parent) as tmp:
        out = Path(tmp) / ("audio" + target.suffix)
        encode(wav, out, info)
        out.replace(target)


if __name__ == "__main__":
    render(Path(sys.argv[1]), Path(sys.argv[2]))
