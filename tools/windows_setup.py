"""Windows one-click setup. All downloaded tools and progress markers stay local."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import traceback
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread
from time import monotonic
from zipfile import BadZipFile, ZipFile

from setup_progress import bar, progress, show
import windows_resources as resources
from library_assets import MEDIA_ONLY, UI, UNITY, stage
from library_layout import asset_path, category
from local_library import CACHE, EXTRA, LIBRARY, ROOT, WORK, bundles, prepare_apk

KIT = ROOT / ".local/oneclick"
WEB = ROOT / "web"
MEDIA = ROOT / "viewer/public/media"
AB = WORK / "ab"
PACKS = WORK / "media_bundles"
DUMP = WORK / "il2cppdumper/dump.cs"
META = "assets/bin/Data/Managed/Metadata/global-metadata.dat"
LIBS = [f"lib/{abi}/libil2cpp.so" for abi in ("arm64-v8a", "armeabi-v7a", "x86_64", "x86")]
SHARED = "assets/bin/Data/sharedassets0.assets"
LOG = KIT / "setup.log"


def run(*args, cwd=ROOT, env=None):
    with LOG.open("a", encoding="utf-8") as log:
        log.write("\n> " + " ".join(map(str, args)) + "\n")
        log.flush()
        with subprocess.Popen(
            args, cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace",
        ) as child:
            label = next((Path(str(a)).name for a in args[1:] if str(a).endswith((".py", ".js"))),
                         Path(args[0]).name)
            start = last = monotonic()
            stop = Event()

            def heartbeat():
                while not stop.wait(3):
                    now = monotonic()
                    if now - last >= 3:
                        show(f"  {label}  已用 {int(now - start)} 秒，距上次进度 {int(now - last)} 秒")

            thread = Thread(target=heartbeat, daemon=True)
            thread.start()
            try:
                for line in child.stdout:
                    log.write(line)
                    log.flush()
                    text = line.strip()
                    if re.match(r"^\[[#-]+\]", text):
                        last = monotonic()
                        show(text, "100.0%" in text)
                    elif re.match(r"^(== |Progress:|\d+ (files|inputs)|\[\d+/|bundles )", text):
                        last = monotonic()
                        show(text[:100], True)
                    elif match := re.fullmatch(r"([\w -]+) (\d+)/(\d+)", text):
                        last = monotonic()
                        done, total = map(int, match.groups()[1:])
                        show(f"{bar(done, total)} {text}", done == total)
            finally:
                stop.set()
                thread.join()
                show(f"  {label}  用时 {monotonic()-start:.1f} 秒", True)
            if child.wait():
                raise RuntimeError(f"{Path(args[0]).name} 执行失败，退出码 {child.returncode}")


def download(name, url, digest):
    path = KIT / name
    algorithm = "sha256" if len(digest) == 64 else "sha512"
    if path.is_file():
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, algorithm).hexdigest() == digest:
                return path
    resources.proxy_mode()
    subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "RemoteSigned", "-File",
                    ROOT / "tools/bootstrap.ps1", "-Name", name, "-Url", url, "-Digest", digest], check=True)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, algorithm).hexdigest() != digest:
            raise ValueError(f"{name} 文件校验失败")
    return path


def extract_exe(archive, *names):
    with ZipFile(archive) as z:
        for name in names:
            entry, = [i for i in z.namelist() if i.split("/")[-1] == name]
            temp = KIT / (name + ".tmp")
            with z.open(entry) as src, temp.open("wb") as dst:
                shutil.copyfileobj(src, dst)
            temp.replace(KIT / name)


def node_ready():
    node = shutil.which("node.exe")
    if not node:
        return False
    try:
        version = subprocess.check_output([node, "--version"], text=True, timeout=5).strip()
        return tuple(map(int, version.lstrip("v").split(".")[:2])) >= (22, 12)
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def check_environment():
    if os.environ.get("CYTUS2_ENV_MODE") == "auto":
        return
    missing = [] if node_ready() else ["Node.js 22.12+"]
    missing.extend(tool for tool in ("ffmpeg", "ffprobe", "pnpm") if not shutil.which(tool))
    if missing:
        print("缺少或需要升级：" + "、".join(missing), flush=True)
        result = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "RemoteSigned",
                                 "-File", ROOT / "tools/bootstrap.ps1", "-ToolsOnly"])
        if result.returncode:
            raise SystemExit(result.returncode)
    os.environ["CYTUS2_ENV_MODE"] = "auto"


def tools():
    if not node_ready():
        archive = download(
            "node-v24.24.0.zip", "https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip",
            "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
        )
        extract_exe(archive, "node.exe")
    if not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        archive = download(
            "ffmpeg-9.1.zip",
            "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip",
            "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd",
        )
        extract_exe(archive, "ffmpeg.exe", "ffprobe.exe")
    pnpm = shutil.which("pnpm")
    if not pnpm:
        # Integrity pinned to the Windows executable in web/pnpm-lock.yaml.
        integrity = "nrd+Tp1We1DGj4DGG5Bea9lZNh9y1PjlLBdEwdInS4D0h0UIDtM7JaGGGDJhNzIwcHASyihWI7HLV+dtG+fhYg=="
        archive = download(
            "pnpm-12.15.0.tgz",
            "https://registry.npmjs.org/@pnpm/exe.win32-x64/-/exe.win32-x64-12.15.0.tgz",
            base64.b64decode(integrity).hex(),
        )
        with tarfile.open(archive) as tar:
            exe, = [i for i in tar if i.isfile() and i.name.endswith(".exe")]
            temp = KIT / "pnpm.tmp"
            with tar.extractfile(exe) as src, temp.open("wb") as out:
                shutil.copyfileobj(src, out)
            pnpm = temp.replace(KIT / "pnpm.exe")
    return pnpm


def discover(root, selected=None):
    """Find one game's asset packs, metadata and native library across split APKs."""
    apks, members = [], {}
    for path in ([selected] if selected else sorted(root.iterdir())):
        if not path.is_file() or path.suffix.lower() != ".apk":
            continue
        try:
            with ZipFile(path) as z:
                names = z.namelist()
        except BadZipFile:
            print(f"跳过无效压缩包 {path.name}")
            continue
        if not any(n in LIBS or n == META or n.startswith(SHARED)
                   or n.startswith("assets/assetpack/") for n in names):
            continue
        for n in names:
            if n in {META, *LIBS} or n.startswith((SHARED, "assets/assetpack/")):
                if n in members and not n.endswith("/"):
                    raise ValueError(f"多个 APK 提供 {n}，请在根目录只保留同一套游戏安装包。")
                members[n] = path
        apks.append(path)
    if not apks or not all(f"assets/assetpack/{key}.ab" in members for key in ("imdata", "osdata")):
        raise ValueError("没有找到 Cytus II 剧情资源，请将整包 APK 或全部拆分 APK 放在仓库根目录（Setup.cmd 旁）。")
    lib = next((n for n in LIBS if n in members), None)
    if META not in members or not lib or not any(n.startswith(SHARED) for n in members):
        raise ValueError("缺少 Unity 数据、元数据或架构包，请补齐拆分 APK。")
    return apks, {n: members[n] for n in (lib, META)}


def dump_classes(inputs):
    if DUMP.exists() and DUMP.stat().st_size:
        return
    archive = download(
        "Il2CppDumper.zip",
        "https://github.com/Perfare/Il2CppDumper/releases/download/v6.7.46/Il2CppDumper-win-v6.7.46.zip",
        "f5fc60dfc5c034c1ff3fc651514416ebd47658a63493207734537fd25fa2dea2",
    )
    extract_exe(archive, "Il2CppDumper.exe")
    with ZipFile(archive) as z:
        config = json.loads(z.read("config.json"))
    config.update(RequireAnyKey=False, GenerateDummyDll=False, GenerateStruct=False)
    (KIT / "config.json").write_text(json.dumps(config), "utf-8")
    with TemporaryDirectory(dir=KIT) as tmp:
        folder = Path(tmp)
        for name, apk in inputs.items():
            with ZipFile(apk) as z, z.open(name) as src, (folder / Path(name).name).open("wb") as dst:
                shutil.copyfileobj(src, dst)
        run(KIT / "Il2CppDumper.exe", folder / "libil2cpp.so", folder / "global-metadata.dat",
            folder, cwd=folder)
        result = folder / "dump.cs"
        if not result.is_file() or not result.stat().st_size:
            raise RuntimeError("Il2CppDumper 未生成 dump.cs，请检查 APK 版本。")
        DUMP.parent.mkdir(parents=True, exist_ok=True)
        result.replace(DUMP)


def stage_files(apks, legacy, hashes=None):
    PACKS.mkdir(parents=True, exist_ok=True)
    for path in apks:
        print(f"  {path.name}", flush=True)
        prepare_apk(path, AB, hashes)
        if not legacy or not (PACKS / "sharedassets0.assets").exists():
            stage(path, UI, LIBRARY, hashes)
    for src in [*AB.glob("*.ab"), UI / "sharedassets0.assets"]:
        dest = PACKS / src.name
        if not dest.exists():
            try:
                os.link(src, dest)
            except OSError:
                shutil.copyfile(src, dest)
            if hashes is not None and src in hashes:
                hashes[dest] = hashes[src]


def same_members(path, archive, chunks):
    if path.stat().st_size != sum(member.file_size for _, member in chunks):
        return False
    with path.open("rb") as local:
        for _, member in sorted(chunks, key=lambda chunk: chunk[0]):
            with archive.open(member) as src:
                while block := src.read(1024 * 1024):
                    if local.read(len(block)) != block:
                        return False
        return not local.read(1)


def clean_staging(apks, work=WORK, *, hashes=None, media_only=False):
    """Remove only exact APK copies. Never traverse a junction, or remove a folder."""
    roots = [work / "ab", work / "media_bundles", work / "uidata"]
    if work.is_symlink() or work.is_junction():
        return 0
    allowed = {d for d in roots if d.is_dir() and not d.is_symlink() and not d.is_junction()}
    removed = 0
    for apk in apks:
        with ZipFile(apk) as z:
            staged = {}
            for item in z.infolist():
                if re.fullmatch(r"assets/assetpack/[\w. -]+\.ab", item.filename):
                    for folder in roots[:2]:
                        staged[folder / Path(item.filename).name] = [(0, item)]
                elif match := UNITY.fullmatch(item.filename):
                    name = match[1] + (match[2] or "")
                    targets = [roots[2] / name]
                    if name == "sharedassets0.assets":
                        targets.append(roots[1] / name)
                    for target in targets:
                        staged.setdefault(target, []).append((int(match[3] or 0), item))
            if media_only:
                staged = {p: chunks for p, chunks in staged.items()
                          if p.name.startswith(MEDIA_ONLY) and p in (hashes or {})}
            verified = set()
            for dest, chunks in progress(staged.items(), "核对中间文件"):
                if dest.parent not in allowed or dest.is_symlink() or not dest.is_file():
                    continue
                try:
                    before = dest.stat()
                    expected = (hashes or {}).get(dest)
                    if expected is not None:
                        key = (before.st_dev, before.st_ino, before.st_mtime_ns, before.st_size, expected)
                        if not before.st_ino or key not in verified:
                            with dest.open("rb") as stream:
                                if hashlib.file_digest(stream, "sha256").digest() != expected:
                                    continue
                            verified.add(key)
                    elif not same_members(dest, z, chunks):
                        continue
                    after = dest.stat()
                    if (not os.path.samestat(after, before) or after.st_mtime_ns != before.st_mtime_ns
                            or after.st_size != before.st_size):
                        continue
                    dest.unlink()
                    if after.st_nlink == 1:
                        removed += after.st_size
                except (OSError, BadZipFile) as exc:
                    print(f"  保留 {dest.name}: {exc}")
    return removed


def web_revision():
    """Detect source updates even when ZIP extraction preserves file dates."""
    digest = hashlib.sha256()
    files = [WEB / name for name in ("index.html", "package.json", "pnpm-lock.yaml", "vite.config.ts")]
    for folder in ("src", "plugins"):
        files.extend(sorted(p for p in (WEB / folder).rglob("*") if p.is_file()))
    for file in files:
        digest.update(file.relative_to(WEB).as_posix().encode() + b"\0")
        digest.update(hashlib.sha256(file.read_bytes().replace(b"\r\n", b"\n")).digest())
    return digest.hexdigest()


def prebuilt_ready():
    dist = WEB / "dist"
    stamp = dist / "prebuilt.json"
    if not stamp.is_file():
        return False
    try:
        saved = json.loads(stamp.read_bytes())
        if saved["revision"] != web_revision():
            return False
        files = saved["files"]
        return ("index.html" in files and len(files) > 1 and
                all(re.fullmatch(r"index\.html|assets/[\w.-]+\.(?:css|js)", name)
                    and hashlib.sha256((dist / name).read_bytes()).hexdigest() == digest
                    for name, digest in files.items()))
    except (OSError, ValueError, KeyError, TypeError):
        return False


def ready():
    files = (WEB / "dist/index.html", WEB / "node_modules/vite/package.json",
             ROOT / "build/spa/data.json", MEDIA / "manifest.json", CACHE / "index.json",
             CACHE / "charts/index.json")
    return (KIT / "complete").is_file() and node_ready() and all(
        f.is_file() and f.stat().st_size for f in files
    )


def archive_outputs():
    """Do not mix generated files from two different APKs, even on a retry."""
    backup = resources.backup_dir(KIT)
    for path in (AB, PACKS, UI, DUMP, WORK / "text", WORK / "text_manifest.json",
                 MEDIA, LIBRARY, ROOT / "build"):
        if path.exists():
            dest = backup / path.relative_to(ROOT)
            dest.parent.mkdir(parents=True, exist_ok=True)
            path.rename(dest)


def known_tracks():
    indexed = CACHE / "index.json"
    if indexed.is_file():
        tracks = [f for f in json.loads(indexed.read_text("utf-8")) if f["ext"] == "flac"]
        if all(asset_path(LIBRARY, f.get("storage", f["path"])).is_file() for f in tracks):
            return {f["src"] for f in tracks}
    return set()


def save_inputs(stamp, current):
    tmp = stamp.with_suffix(".tmp")
    tmp.write_text(json.dumps(current), "utf-8")
    tmp.replace(stamp)


def main():
    KIT.mkdir(parents=True, exist_ok=True)
    os.environ.update(PYTHONUTF8="1", PYTHONPATH=str(ROOT / "tools"), CYTUS2_PROGRESS="1")
    os.environ.pop("CYTUS2_MEDIA_DIR", None)
    os.environ["PATH"] = str(KIT) + os.pathsep + os.environ["PATH"]
    if "--start" in sys.argv and "--check" not in sys.argv and ready():
        from chart_library import upgrade_story_charts
        upgrade_story_charts(ROOT)
        marker = KIT / "complete"
        revision = web_revision()
        if marker.read_bytes() != revision.encode():
            print("检测到网页源码更新，正在重新构建。")
            run("node.exe", "node_modules/vite/bin/vite.js", "build", cwd=WEB)
            marker.write_bytes(revision.encode())
        print("资源已就绪，正在打开本地阅读器。")
        return

    local = "--local" in sys.argv
    if "--check" not in sys.argv and ("--start" not in sys.argv or not (KIT / "complete").is_file()):
        check_environment()
    print("[1/7] 准备本地资源")
    selected = None if local else resources.ensure_resources(ROOT, KIT, verify="--check" in sys.argv)
    apks, inputs = discover(ROOT, selected)
    if "--check" in sys.argv:
        print("资源检查完成。")
        return
    stamp = KIT / "inputs.json"
    signature = [[p.name, p.stat().st_size, p.stat().st_mtime_ns] for p in apks]
    extra = dict(bundles(EXTRA))
    current = {
        "apk": signature,
        "pack_version": resources.PACK_VERSION if selected else None,
        "packs": {k: resources.fingerprint(p) for k, p in extra.items()},
    }
    previous = json.loads(stamp.read_text("utf-8")) if stamp.is_file() else None
    if selected and isinstance(previous, dict) and previous.get("apk") == resources.APK_SHA:
        if selected.stat().st_size == resources.APK_SIZE:
            previous["apk"] = signature
    # Older launchers saved only the APK stat tuple. Adopt a matching installation.
    if previous == signature or (isinstance(previous, dict) and "pack_version" not in previous
                                 and previous.get("apk") == current["apk"]):
        if ready() and set(extra) <= known_tracks():
            save_inputs(stamp, current)
            previous = current
        else:
            previous = {"apk": current["apk"]}
    check_environment()
    LOG.write_text("", encoding="utf-8")
    print(f"  详细进度：{LOG}")
    if previous and (not isinstance(previous, dict) or previous.get("apk") != current["apk"]
                     or (selected and previous.get("pack_version", resources.PACK_VERSION) != resources.PACK_VERSION)):
        if local:
            raise ValueError("本地安装包版本已变化，请使用新的源码目录进行手动安装。")
        archive_outputs()
    legacy = (LIBRARY / "文件清单.csv").exists() and (CACHE / "index.json").exists()
    if not legacy and not stamp.exists() and shutil.disk_usage(ROOT).free < 15 * 1024**3:
        print("提示：下载资源后建议再预留 15 GB 供解包和构建使用。")
    pnpm = tools()
    registries = [os.environ.get("CYTUS2_NPM"), "https://registry.npmjs.org", "https://registry.npmmirror.com"]
    registries = list(dict.fromkeys(filter(None, registries)))
    threads = os.environ.get("CYTUS2_THREADS", "4")
    if not re.fullmatch(r"[1-8]", threads):
        threads = "4"
    for registry in registries:
        if not re.fullmatch(r"https://[a-zA-Z0-9._:/-]+", registry):
            raise ValueError("CYTUS2_NPM 必须是 HTTPS 软件源地址。")
        route = resources.routes(resources.urlsplit(registry).hostname)[0]
        print("安装前端依赖", registry, "直连" if route == "DIRECT" else "代理", flush=True)
        try:
            run(pnpm, "install", "--frozen-lockfile", "--fetch-timeout=25000",
                "--network-concurrency=" + threads, "--registry=" + registry, cwd=WEB, env=resources.route_env(route))
            break
        except RuntimeError:
            if registry == registries[-1]:
                raise
            print("前端依赖安装失败，切换下载源……")
    complete = KIT / "complete"
    was_complete = complete.exists()
    complete.unlink(missing_ok=True)
    save_inputs(stamp, current)
    print("[2/7] 提取本地资源和剧情所需的类型信息")
    hashes = {} if "--keep-staging" not in sys.argv else None
    stage_files(apks, legacy, hashes)
    dump_classes(inputs)
    print("[3/7] 导出文本并构建剧情数据库")
    if not (WORK / "text_manifest.json").exists() or not (WORK / "text/imdata/im_lock_condition_data").exists():
        run(sys.executable, "dump_all.py", cwd=WORK)
    run(sys.executable, "-m", "cytus2db", "build", "--out", ROOT / "build", "--input", WORK)
    print("[4/7] 导出剧情图片、字幕、视频、音效与曲绘")
    manifest = MEDIA / "manifest.json"
    media = json.loads(manifest.read_text("utf-8")) if manifest.exists() else {}
    if not all(media.get(k) for k in ("images", "videos", "songCovers", "logos", "oaAssets")):
        run(sys.executable, "-u", "export_media.py", "--staged", cwd=WORK)
    if hashes and not legacy:
        released = clean_staging(apks, hashes=hashes, media_only=True)
        print(f"提前释放了 {released / 1024**3:.2f} GiB 媒体中间文件。")
    print("[5/7] 分类导出补充素材，首次处理需要较长时间")
    if not legacy and not (category(LIBRARY, "13 Unity 对象数据") / "objects.zip").exists():
        run(sys.executable, "-u", "tools/library_assets.py", "--compact")
    print("[6/7] 导入曲目并生成本地索引")
    indexed = CACHE / "index.json"
    known = known_tracks()
    args = [] if known and set(extra) <= known and (legacy or was_complete) else ["--import-songs", "--with-charts"]
    run(sys.executable, "-u", "tools/local_library.py", "--compact", *args)
    if "--with-charts" not in args:
        run(sys.executable, "-u", "tools/chart_library.py")
    if any(category(LIBRARY, "13 Unity 对象数据").glob("*.zip")):
        run(sys.executable, "-u", "tools/simulator_data.py")
    print("[7/7] 准备本地网页")
    if prebuilt_ready():
        print("复用与源码一致的预构建网页。")
    else:
        run(pnpm, "build", cwd=WEB)
    for file in (WEB / "dist/index.html", ROOT / "build/spa/data.json", manifest, indexed,
                 CACHE / "charts/index.json"):
        if not file.is_file() or not file.stat().st_size:
            raise FileNotFoundError(file)
    # No cleanup on a failed build. Existing exports are retired only after an
    # exact round trip, and the player reads self-contained banks after setup.
    if selected:
        from compact_library import prepare, publish

        rows = json.loads(indexed.read_bytes())
        if any(f["ext"] == "flac" and not f.get("storage") for f in rows):
            print("正在逐个验证旧音频，不能完全还原的文件会保留。")
            prepare(rows, selected)
            publish(rows)
    if "--keep-staging" not in sys.argv:
        print("正在检查并清理可从 APK 重建的中间文件……")
        removed = clean_staging(apks, hashes=hashes)
        print(f"  清理了 {removed / 1024**3:.2f} GiB 中间文件。")
    complete.write_bytes(web_revision().encode())
    print("准备完成。以后双击 Start.cmd 即可。")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"\n安装失败：{exc}")
        if LOG.parent.is_dir():
            with LOG.open("a", encoding="utf-8") as log:
                traceback.print_exc(file=log)
            print(f"详细日志：{LOG}")
        sys.exit(1)
