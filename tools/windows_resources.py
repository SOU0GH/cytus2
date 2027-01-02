"""Pinned local inputs for the Windows reader. No credentials or cookies on disk."""

from __future__ import annotations

import hashlib
import http.cookiejar
import json
import os
from functools import lru_cache
import re
import shutil
import subprocess
import time
import zlib
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
from tempfile import TemporaryDirectory, mkdtemp
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener
from zipfile import BadZipFile, ZipFile

from setup_progress import bar, progress, show
from range_download import try_ranges
from local_library import bundles

APK_NAME = "Cytus II_5.3.1.apk"
APK_URL = "https://5play.org/en/download/174811-cytus-2-5.3.1-mod-t-5play.html"
APK_SIZE = 3_815_101_484
APK_SHA = "bc6331441514d951959b7a48787237994f206b73a9ba1a2b7002f2b97d0b882a"
PACK_NAME = "Cytus2_AssetBundles.zip"
PACK_URL = "https://1drv.ms/u/c/8d9f242cc5ad1470/IQABbuV0Sev4TYcai5a0_Ql0AXEy3JeNWKvGgablMd28ans"
PACK_SIZE = 743_753_750
PACKS = json.loads(Path(__file__).with_name("windows_packs.json").read_text("utf-8"))
PACK_VERSION = hashlib.sha256(json.dumps(PACKS, sort_keys=True).encode()).hexdigest()
INVALID_ZIP = (BadZipFile, ValueError, RuntimeError, EOFError, zlib.error)


def fingerprint(path):
    stat = path.stat()
    return [stat.st_size, stat.st_mtime_ns, stat.st_ino]


def matches(path, size, digest, cache):
    if not path or not path.is_file() or path.stat().st_size != size:
        return False
    tag = [digest, *fingerprint(path)]
    if cache.get(str(path)) != tag:
        with path.open("rb") as stream:
            hasher = hashlib.sha256()
            update = 0
            while block := stream.read(1024 * 1024):
                hasher.update(block)
                if size >= 64 * 1024**2 and (time.monotonic() >= update or stream.tell() == size):
                    show(f"{bar(stream.tell(), size)} 校验 {path.name}", stream.tell() == size)
                    update = time.monotonic() + 1
            if hasher.hexdigest() != digest:
                return False
        cache[str(path)] = tag
    return True


class DownloadPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.link = ""
        self.digest = ""
        self.delay = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "a" and attrs.get("id") == "btn-download-cdn":
            self.link = attrs.get("href") or ""

    def handle_data(self, data):
        if re.fullmatch(r"[\da-fA-F]{64}", data.strip()):
            self.digest = data.strip().lower()
        if match := re.search(r"download button will appear in (\d+) seconds?", data, re.I):
            self.delay = int(match[1])


def proxy_mode():
    mode = os.getenv("CYTUS2_PROXY_MODE", "").lower()
    if mode not in ("auto", "direct"):
        if os.isatty(0):
            print("是否允许本次安装使用已配置的 HTTP 代理？不会修改系统设置。")
            mode = "auto" if input("1. 自动比较直连与代理响应速度  2. 仅直连  请选择: ").strip() == "1" else "direct"
        else:
            mode = "direct"
        os.environ["CYTUS2_PROXY_MODE"] = mode
    return mode


@lru_cache(maxsize=16)
def routes(host):
    if proxy_mode() == "direct":
        return ["DIRECT"]
    result = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "RemoteSigned",
                             "-File", Path(__file__).with_name("download_routes.ps1"), "-Site", host],
                            capture_output=True, text=True, check=True)
    return result.stdout.splitlines() or ["DIRECT"]


def route_env(route):
    env = os.environ.copy()
    for name in ("ALL_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "NPM_CONFIG_PROXY", "NPM_CONFIG_HTTPS_PROXY"):
        env.pop(name, None)
    if route == "DIRECT":
        env["NO_PROXY"] = "*"
    else:
        env["HTTP_PROXY"] = env["HTTPS_PROXY"] = route
    return env


def apk_link(route="DIRECT"):
    # Fetch the public page only. The CDN provides a short-lived signed GET URL.
    page = DownloadPage()
    try:
        html = subprocess.check_output([
            "curl.exe", "-q", "-fsSL", "--proto", "=https", "--max-time", "40",
            "--max-filesize", "1048576", APK_URL,
        ], env=route_env(route))
    except subprocess.CalledProcessError as exc:
        raise OSError("无法打开 5play 下载页") from exc
    page.feed(html.decode("utf-8", errors="replace"))
    page.close()
    target = urlsplit(page.link)
    if page.digest != APK_SHA:
        raise ValueError(f"5play 页面未提供匹配的 5.3.1 校验值，请核对 {APK_URL}")
    if (target.scheme != "https" or not (target.hostname or "").endswith(".r2.cloudflarestorage.com")
            or not target.path.startswith("/5play/files/")
            or not target.path.endswith("/cytus-2-5.3.1-mod-t-5play.apk")
            or page.delay is None or page.delay > 120):
        raise ValueError(f"无法确认 5play 下载按钮，请从 {APK_URL} 手动下载并放在 Start.cmd 旁。")
    print(f"  5play 页面校验通过，等待 {page.delay} 秒……", flush=True)
    time.sleep(page.delay)
    return page.link


def transfer(opener, url, part, size, route="DIRECT"):
    if url == APK_URL:
        url = apk_link(route)
    else:
        # OneDrive needs the public share's session cookie on download.
        with opener.open(Request(url, method="HEAD"), timeout=40):
            pass
        url += "?download=1"
    start = part.stat().st_size if part.exists() else 0
    if try_ranges(opener, url, part, size, start):
        return
    start = part.stat().st_size if part.exists() else 0
    headers = {"Range": f"bytes={start}-"} if start else {}
    with opener.open(Request(url, headers=headers), timeout=100) as response:
        if response.status == 200:
            start = 0  # Server ignored Range. Never append a complete file to a partial one.
        elif response.status != 206 or response.headers.get("Content-Range") != f"bytes {start}-{size-1}/{size}":
            raise ValueError("下载服务器返回了不匹配的续传范围。")
        length = response.headers.get("Content-Length")
        if "text/html" in response.headers.get("Content-Type", "") or (length and int(length) != size-start):
            raise ValueError("下载服务器返回了网页或大小不符的文件，请检查链接与版本。")
        done = start
        update = 0
        with part.open("ab" if start else "wb") as out:
            while block := response.read(1024 * 1024):
                done += len(block)
                if done > size:
                    raise ValueError("下载内容超过预期大小。")
                out.write(block)
                if time.monotonic() >= update or done == size:
                    show(f"{bar(done, size)} 下载 {done//1048576}/{size//1048576} MiB", done == size)
                    update = time.monotonic() + 1
        if done != size:
            raise OSError("下载中断")


def download(kit, name, url, size):
    source = "5play" if url == APK_URL else "OneDrive"
    part = kit / (name + ".part")
    if part.exists() and part.stat().st_size > size:
        part.unlink()
    for attempt in range(3):
        received = part.stat().st_size if part.exists() else 0
        if received == size:
            return part
        if shutil.disk_usage(kit).free < size - received:
            raise OSError(f"空间不足，下载 {name} 还需 {(size-received)/1024**3:.2f} GB。")
        choices = routes(urlsplit(url).hostname)
        route = choices[attempt % len(choices)]
        label = "直连" if route == "DIRECT" else "代理"
        print(f"[{label}] 从 {source} 下载 {name}（第 {attempt+1} 次，已完成 {received/size:.1%}）", flush=True)
        try:
            proxies = {} if route == "DIRECT" else {"https": route}
            opener = build_opener(ProxyHandler(proxies), HTTPCookieProcessor(http.cookiejar.CookieJar()))
            transfer(opener, url, part, size, route)
            return part
        except (OSError, HTTPException) as exc:
            # A 403 from the APK CDN can mean the signed URL expired. Refresh on retry.
            if attempt == 2 or (url != APK_URL and isinstance(exc, HTTPError) and exc.code in (401, 403, 404)):
                raise RuntimeError(f"{name} 下载失败（{exc}）。请稍后重试，或手动将文件放到 Start.cmd 旁。") from exc
            retry = exc.headers.get("Retry-After", "") if isinstance(exc, HTTPError) else ""
            delay = min(int(retry), 120) if retry.isdigit() else 5 * (attempt+1)
            print(f"  连接中断或请求受限，{delay} 秒后续传。", flush=True)
            time.sleep(delay)


def backup_dir(kit):
    folder = kit / "backups"
    folder.mkdir(exist_ok=True)
    dest = Path(mkdtemp(prefix=time.strftime("%Y%m%d-%H%M%S-"), dir=folder))
    print(f"旧文件备份目录：{dest}", flush=True)
    return dest


def install(src, target, kit, backup=None):
    if target.exists():
        backup = backup or backup_dir(kit)
        target.rename(backup / target.name)
    try:
        src.replace(target)
    except OSError:
        if backup and (backup / target.name).exists():
            (backup / target.name).rename(target)
        raise
    return backup


def ensure_apk(root, kit, cache, verify):
    target = root / APK_NAME
    candidates = [p for p in sorted(root.glob("*.apk")) if p.is_file()
                  and not p.stem.lower().endswith((".part", ".tmp", ".crdownload"))]
    if not verify and candidates:
        if target not in candidates and len(candidates) > 1:
            raise ValueError(f"根目录有多个 APK，请将要使用的整包命名为 {APK_NAME}")
        path = target if target in candidates else candidates[0]
        print(f"直接使用本地 {path.name}")
        return path
    for path in candidates:
        if matches(path, APK_SIZE, APK_SHA, cache):
            print(f"复用已校验的 {path.name}")
            return path
    part = download(kit, APK_NAME, APK_URL, APK_SIZE)
    if part.stat().st_size != APK_SIZE:
        raise OSError("APK 尚未下载完成，保留断点。")
    if verify and not matches(part, APK_SIZE, APK_SHA, {}):
        part.unlink()
        raise ValueError("APK 校验失败，未替换原文件。请重试或手动提供 5.3.1 整包。")
    install(part, target, kit)
    if verify:
        cache[str(target)] = [APK_SHA, *fingerprint(target)]
    return target


def unpack(archive, staging, missing, *, verify=True):
    # Only write known flat bundle names. Never use a ZIP member as a destination path.
    with ZipFile(archive) as z:
        for item in progress(z.infolist(), "解包扩展曲包"):
            path = Path(item.filename)
            if item.is_dir() or path.suffix.lower() != ".ab":
                continue
            name = path.parent.name if path.parent.name in missing else path.name
            if name not in missing:
                continue
            size, digest = PACKS[name]
            out = staging / name
            if (verify and item.file_size != size) or out.exists():
                raise ValueError(f"曲包版本不匹配：{name}")
            with z.open(item) as src, out.open("xb") as dst:
                shutil.copyfileobj(src, dst)
            if verify and not matches(out, size, digest, {}):
                raise ValueError(f"曲包校验失败：{name}")
    if any(not (staging / name).is_file() for name in missing):
        raise ValueError("压缩包缺少指定版本的曲包文件。")


def ensure_packs(root, kit, cache, verify):
    folder = root / "AssetBundles"
    existing = dict(bundles(folder))
    if verify:
        missing = [name for name, spec in progress(PACKS.items(), "校验扩展曲包")
                   if not matches(existing.get(name), *spec, cache)]
    else:
        missing = [name for name in PACKS if name not in existing]
    print(f"可复用扩展曲包 {len(PACKS)-len(missing)}/{len(PACKS)}", flush=True)
    if not missing:
        return
    folder.mkdir(exist_ok=True)
    archive = root / PACK_NAME
    if not verify and not archive.is_file():
        for candidate in sorted(root.glob("*.zip")):
            if not candidate.is_file() or candidate.stem.lower().endswith((".part", ".tmp", ".crdownload")):
                continue
            try:
                with ZipFile(candidate) as z:
                    if any(Path(n).name in PACKS or Path(n).parent.name in PACKS for n in z.namelist()):
                        archive = candidate
                        break
            except BadZipFile:
                continue
    with TemporaryDirectory(dir=kit) as tmp:
        staging = Path(tmp)
        if archive.is_file():
            try:
                unpack(archive, staging, missing, verify=verify)
            except INVALID_ZIP:
                if not verify:
                    raise ValueError(f"本地 {archive.name} 无法解包或曲包不全，请检查文件或运行 Setup.cmd --check。")
                print("本地曲包 ZIP 无效，保留原文件并下载指定版本。")
                for name in missing:
                    (staging / name).unlink(missing_ok=True)
                archive = None
        else:
            archive = None
        if archive is None:
            part = download(kit, PACK_NAME, PACK_URL, PACK_SIZE)
            if part.stat().st_size != PACK_SIZE:
                raise OSError("扩展包尚未下载完成，保留断点。")
            try:
                unpack(part, staging, missing, verify=verify)
            except INVALID_ZIP as exc:
                part.unlink()
                raise ValueError(f"下载的曲包校验失败，原文件已保留。{exc}") from exc
            install(part, root / PACK_NAME, kit)
        backup = None
        for name in missing:
            dest = folder / name
            backup = install(staging / name, dest, kit, backup)
            if verify:
                cache[str(dest)] = [PACKS[name][1], *fingerprint(dest)]
    print(f"已补齐 {len(missing)} 个曲包文件。")


def ensure_resources(root, kit, *, verify=False):
    saved = kit / "verified.json"
    try:
        cache = json.loads(saved.read_text("utf-8"))
        if not isinstance(cache, dict):
            cache = {}
    except (FileNotFoundError, ValueError):
        cache = {}
    apk = ensure_apk(root, kit, cache, verify)
    ensure_packs(root, kit, cache, verify)
    if not verify:
        return apk
    temp = saved.with_suffix(".tmp")
    temp.write_text(json.dumps(cache, ensure_ascii=False), "utf-8")
    temp.replace(saved)
    return apk
