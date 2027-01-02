"""Exercise installation and resume using only tiny synthetic files."""

import hashlib
from io import BytesIO
from zipfile import ZipFile

import pytest

import windows_resources as wr


def spec(data):
    return len(data), hashlib.sha256(data).hexdigest()


APK = b"version 5.3.1"
SONG = "songdata_test_001.ab"
DATA = b"one bundle"


def make_pack(data=DATA):
    out = BytesIO()
    with ZipFile(out, "w") as z:
        z.writestr(f"AssetBundles/{SONG}/cached.ab", data)
        z.writestr("../unrelated.txt", b"never extract")
    return out.getvalue()


@pytest.fixture
def env(tmp_path, monkeypatch):
    kit = tmp_path / ".local/oneclick"
    kit.mkdir(parents=True)
    calls = []

    def download(folder, name, url, size):
        calls.append(name)
        path = folder / (name + ".part")
        path.write_bytes(APK if name == wr.APK_NAME else make_pack())
        return path

    monkeypatch.setattr(wr, "download", download)
    monkeypatch.setattr(wr, "PACK_SIZE", len(make_pack()))
    monkeypatch.setattr(wr, "APK_SIZE", len(APK))
    monkeypatch.setattr(wr, "APK_SHA", spec(APK)[1])
    monkeypatch.setattr(wr, "PACKS", {SONG: spec(DATA)})
    return tmp_path, kit, calls


def test_first_install_then_offline_and_local_zip_repair(env):
    root, kit, calls = env
    apk = wr.ensure_resources(root, kit)
    assert calls == [wr.APK_NAME, wr.PACK_NAME]
    assert apk.read_bytes() == APK
    assert not (kit / "unrelated.txt").exists()
    song = root / "AssetBundles" / SONG
    assert song.read_bytes() == DATA
    calls.clear()
    renamed = apk.rename(root / "renamed.apk")
    assert wr.ensure_resources(root, kit) == renamed
    song.unlink()
    wr.ensure_resources(root, kit)
    assert not calls and song.read_bytes() == DATA


def test_wrong_apk_preserved_and_valid_unity_cache_reused(env):
    root, kit, calls = env
    path = root / wr.APK_NAME
    wrong = b"X" * len(APK)
    path.write_bytes(wrong)
    cache = root / "AssetBundles" / SONG / "hash.ab"
    cache.parent.mkdir(parents=True)
    cache.write_bytes(DATA)
    assert wr.ensure_resources(root, kit, verify=True).read_bytes() == APK
    assert calls == [wr.APK_NAME]
    assert next((kit / "backups").glob("*/*.apk")).read_bytes() == wrong
    assert cache.read_bytes() == DATA


def test_bad_local_pack_replaced_without_touching_other_files(env):
    root, kit, calls = env
    (root / wr.APK_NAME).write_bytes(APK)
    (root / wr.PACK_NAME).write_bytes(make_pack(b"x" * len(DATA)))
    folder = root / "AssetBundles"
    folder.mkdir()
    (folder / SONG).write_bytes(b"old")
    other = folder / "songdata_extra.ab"
    other.write_bytes(b"other")
    wr.ensure_resources(root, kit, verify=True)
    assert calls == [wr.PACK_NAME]
    assert (folder / SONG).read_bytes() == DATA
    assert next((kit / "backups").glob("*/*.ab")).read_bytes() == b"old"
    assert other.read_bytes() == b"other"


def test_bad_download_does_not_overwrite(env, monkeypatch):
    root, kit, calls = env
    apk = root / wr.APK_NAME
    apk.write_bytes(b"old")
    monkeypatch.setattr(wr, "APK_SHA", "0" * 64)
    with pytest.raises(ValueError, match="校验失败"):
        wr.ensure_resources(root, kit, verify=True)
    assert apk.read_bytes() == b"old"
    assert not list(kit.glob("*.part"))


class Opener:
    def __init__(self, status, data, headers):
        self.response = BytesIO(data)
        self.response.status = status
        self.response.headers = headers

    def open(self, request, timeout):
        if request.get_method() == "HEAD":
            return BytesIO()
        assert request.headers["Range"] == "bytes=3-"
        return self.response


@pytest.mark.parametrize("status", [200, 206])
def test_resume_or_restart_when_range_ignored(tmp_path, status):
    part = tmp_path / "file.part"
    part.write_bytes(b"abc")
    response = Opener(status, b"def" if status == 206 else b"abcdef", {"Content-Range": "bytes 3-5/6"})
    wr.transfer(response, "https://example.invalid/file", part, 6)
    assert part.read_bytes() == b"abcdef"


@pytest.mark.parametrize("status,headers", [
    (206, {"Content-Range": "bytes 2-4/6"}),
    (200, {"Content-Type": "text/html"}),
])
def test_reject_login_page_and_wrong_range(tmp_path, status, headers):
    part = tmp_path / "file.part"
    part.write_bytes(b"abc")
    with pytest.raises(ValueError):
        wr.transfer(Opener(status, b"def", headers), "https://example.invalid/file", part, 6)
    assert part.read_bytes() == b"abc"


def test_apk_resolves_each_time_and_resumes_without_onedrive(monkeypatch, tmp_path):
    base = "https://cdn.r2.cloudflarestorage.com/5play/files/2026-11/cytus-2-5.3.1-mod-t-5play.apk"
    waits = []
    pages = iter(["one", "two"])

    def page(args, *, env):
        assert env["NO_PROXY"] == "*"
        assert args[-1] == wr.APK_URL
        return (f'<a href="{base}?token={next(pages)}&amp;v=1" id="btn-download-cdn"></a>'
                f'<code>{wr.APK_SHA}</code>The download button will appear in 7 seconds').encode()

    class CDN(Opener):
        def open(self, request, timeout):
            assert request.get_method() == "GET"
            assert request.full_url == base + "?token=two&v=1"
            return super().open(request, timeout)

    monkeypatch.setattr(wr.subprocess, "check_output", page)
    monkeypatch.setattr(wr.time, "sleep", waits.append)
    assert wr.apk_link() == base + "?token=one&v=1"
    part = tmp_path / "test.part"
    part.write_bytes(b"abc")
    wr.transfer(CDN(206, b"def", {"Content-Range": "bytes 3-5/6"}), wr.APK_URL, part, 6)
    assert part.read_bytes() == b"abcdef"
    assert waits == [7, 7]


@pytest.mark.parametrize("digest,host", [("0" * 64, "cdn.r2.cloudflarestorage.com"),
                                        (wr.APK_SHA, "r2.cloudflarestorage.com.example.invalid")])
def test_apk_rejects_wrong_hash_or_unrelated_button(monkeypatch, digest, host):
    page = (f'<a id="btn-download-cdn" href="https://{host}/5play/files/cytus-2-5.3.1-mod-t-5play.apk"></a>'
            f'<code>{digest}</code>The download button will appear in 7 seconds')
    monkeypatch.setattr(wr.subprocess, "check_output", lambda args, **kwargs: page.encode())
    with pytest.raises(ValueError, match="5play"):
        wr.apk_link()

def test_direct_route_never_probes(monkeypatch):
    monkeypatch.setenv("CYTUS2_PROXY_MODE", "direct")
    monkeypatch.setenv("HTTPS_PROXY", "http://localhost:9999")
    assert wr.routes("direct.invalid") == ["DIRECT"]
    env = wr.route_env("DIRECT")
    assert env["NO_PROXY"] == "*" and "HTTPS_PROXY" not in env
    assert wr.os.environ["HTTPS_PROXY"] == "http://localhost:9999"


def test_route_failover_preserves_partial(monkeypatch, tmp_path):
    seen = []
    monkeypatch.setattr(wr, "routes", lambda host: ["DIRECT", "http://localhost:1234"])
    monkeypatch.setattr(wr.time, "sleep", lambda seconds: None)

    def transfer(opener, url, part, size, route):
        seen.append(route)
        if len(seen) == 1:
            part.write_bytes(b"abc")
            raise OSError("offline")
        assert part.read_bytes() == b"abc"
        part.write_bytes(b"abcdef")

    monkeypatch.setattr(wr, "transfer", transfer)
    assert wr.download(tmp_path, "file", wr.APK_URL, 6).read_bytes() == b"abcdef"
    assert seen == ["DIRECT", "http://localhost:1234"]

def test_local_inputs_skip_hashing_and_leave_parts(env, monkeypatch):
    root, kit, calls = env
    apk = root / "mine.apk"
    apk.write_bytes(b"local")
    (root / "songs.zip").write_bytes(make_pack(b"custom"))
    part = kit / (wr.APK_NAME + ".part")
    part.write_bytes(b"unfinished")
    monkeypatch.setattr(wr, "matches", lambda *args: pytest.fail("unexpected hash"))
    assert wr.ensure_resources(root, kit) == apk
    assert (root / "AssetBundles" / SONG).read_bytes() == b"custom"
    assert wr.ensure_resources(root, kit) == apk
    assert part.read_bytes() == b"unfinished" and not calls


def test_partial_files_not_local_inputs(env):
    root, kit, calls = env
    for name in ("test.apk.part", "test.part.apk", "test.zip.part", "test.part.zip"):
        (root / name).write_bytes(b"incomplete")
    wr.ensure_resources(root, kit)
    assert calls == [wr.APK_NAME, wr.PACK_NAME]

def test_default_download_no_hash(env, monkeypatch):
    root, kit, calls = env
    monkeypatch.setattr(wr, "matches", lambda *args: pytest.fail("unexpected digest"))
    assert wr.ensure_resources(root, kit).read_bytes() == APK
    assert (root / "AssetBundles" / SONG).read_bytes() == DATA
    assert not (kit / "verified.json").exists()


def test_truncated_download_not_promoted(env, monkeypatch):
    root, kit, calls = env
    monkeypatch.setattr(wr, "APK_SIZE", len(APK) + 1)
    with pytest.raises(OSError, match="保留断点"):
        wr.ensure_resources(root, kit)
    assert not (root / wr.APK_NAME).exists()
    assert (kit / (wr.APK_NAME + ".part")).read_bytes() == APK
