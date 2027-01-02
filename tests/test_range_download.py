"""Exercise the two transfer paths against synthetic data on loopback only."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock, Thread
from time import sleep
from urllib.request import ProxyHandler, build_opener

import pytest

import range_download as rd
import windows_resources as wr


@pytest.mark.parametrize("case", ["parallel", "ignored", "short", "busy", "wrong", "single"])
@pytest.mark.parametrize("apk", [True, False])
def test_ranges(tmp_path, monkeypatch, case, apk):
    monkeypatch.setattr(rd, "BLOCK", 4096)
    monkeypatch.setenv("CYTUS2_DOWNLOAD_THREADS", "1" if case == "single" else "8")
    content = bytes(range(251)) * 401
    part = tmp_path / "input.part"
    part.write_bytes(content[:137])
    requests = []
    lock = Lock()
    active = peak = 0

    class Handler(BaseHTTPRequestHandler):
        def do_HEAD(self):
            self.send_response(200)
            self.end_headers()

        def do_GET(self):
            nonlocal active, peak
            first, last = self.headers["Range"][6:].split("-")
            start = int(first)
            end = int(last) if last else len(content) - 1
            with lock:
                requests.append((start, last))
                active += 1
                peak = max(active, peak)
            try:
                sleep(0.02)
                fault = last and start == 137 + 2 * rd.BLOCK
                if fault and case == "busy":
                    self.send_response(429)
                    self.send_header("Retry-After", "0")
                    self.end_headers()
                    return
                if case == "ignored":
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(content)
                    return
                self.send_response(206)
                pos = 0 if fault and case == "wrong" else start
                self.send_header("Content-Range", f"bytes {pos}-{end}/{len(content)}")
                self.end_headers()
                if fault and case == "short":
                    end -= 1
                self.wfile.write(content[start:end + 1])
            finally:
                with lock:
                    active -= 1

    class Server(ThreadingHTTPServer):
        request_queue_size = 32

    with Server(("127.0.0.1", 0), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/input"
        monkeypatch.setattr(wr, "apk_link", lambda route: url)
        thread = Thread(target=server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        try:
            wr.transfer(build_opener(ProxyHandler({})), wr.APK_URL if apk else url, part, len(content))
        finally:
            server.shutdown()
            thread.join()
    assert part.read_bytes() == content
    if case == "parallel":
        assert 1 < peak <= 8
        assert all(end for _, end in requests)
    elif case == "single":
        assert requests == [(137, "")]
    elif case == "ignored":
        assert requests[-1] == (137, "")
    else:
        assert requests[-1] == (137 + 2 * rd.BLOCK, "")


def test_adaptive_limit(monkeypatch, tmp_path):
    from io import BytesIO
    from itertools import count
    from types import SimpleNamespace

    monkeypatch.setattr(rd, "BLOCK", 1)
    monkeypatch.setenv("CYTUS2_DOWNLOAD_THREADS", "32")
    # First double throughput, then plateau at 32 connections.
    ticks = count()
    def clock():
        n = next(ticks)
        return min(n, 9) + max(0, n - 9) / 2
    monkeypatch.setattr(rd, "time", SimpleNamespace(monotonic=clock))
    levels = []
    monkeypatch.setattr(rd, "show", lambda message, final: levels.append(message.split(" 路")[0].split()[-1]))

    class Source:
        def open(self, request, timeout):
            span = request.headers["Range"][6:]
            response = BytesIO(b"x")
            response.status = 206
            response.headers = {"Content-Range": f"bytes {span}/80"}
            return response

    assert rd.try_ranges(Source(), "https://example.invalid", tmp_path / "part", 80, 0)
    assert list(dict.fromkeys(levels)) == ["8", "16", "32"]
    assert levels[-1] == "16"
