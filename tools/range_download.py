"""Bounded HTTP range downloads. A .part file is always a contiguous prefix."""

import os
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.request import Request

from setup_progress import bar, show

BLOCK = 4 * 1024 * 1024


def worker_limit():
    value = os.getenv("CYTUS2_DOWNLOAD_THREADS", os.getenv("CYTUS2_THREADS", "32"))
    if value.isascii() and value.isdigit() and len(value) <= 2 and 1 <= int(value) <= 32:
        return int(value)
    return 32


def try_ranges(opener, url, part, size, start):
    """Return True on completion, False to resume with one stream."""
    limit = worker_limit()
    if limit == 1 or size - start <= 2 * BLOCK:
        return False

    def fetch(offset):
        end = min(offset + BLOCK, size) - 1
        headers = {"Range": f"bytes={offset}-{end}", "Accept-Encoding": "identity"}
        with opener.open(Request(url, headers=headers), timeout=40) as response:
            if (response.status != 206
                    or response.headers.get("Content-Range") != f"bytes {offset}-{end}/{size}"
                    or "text/html" in response.headers.get("Content-Type", "").lower()):
                raise OSError("服务器未返回指定范围")
            data = response.read(end - offset + 2)
            if len(data) != end - offset + 1:
                raise OSError("分段长度不符")
            return data

    # Prove support before opening concurrent connections. Never preallocate
    # or publish out-of-order bytes: even a hard stop is safe to resume.
    offsets = iter(range(start, size, BLOCK))
    pending = deque()
    error = None
    with part.open("ab") as out, ThreadPoolExecutor(max_workers=limit) as pool:
        active = 1
        previous = 1
        done = baseline = start
        last_rate = 0
        tuning = True
        since = update = time.monotonic()
        try:
            while done < size:
                while len(pending) < active:
                    offset = next(offsets, None)
                    if offset is None:
                        break
                    pending.append(pool.submit(fetch, offset))
                try:
                    data = pending.popleft().result()
                except (OSError, HTTPException) as exc:
                    error = exc
                    break
                out.write(data)
                done += len(data)
                now = time.monotonic()
                if active == 1:
                    active = min(limit, 8)
                    since, baseline = now, done
                    print(f"支持分段下载，起始 {active} 路，上限 {limit} 路", flush=True)
                elif tuning and now - since >= 2 and done - baseline >= active * BLOCK:
                    rate = (done - baseline) / (now - since)
                    if last_rate and rate < last_rate * 1.05:
                        active = previous
                        tuning = False
                    elif active < limit:
                        previous, active = active, min(limit, active * 2)
                    else:
                        tuning = False
                    last_rate, since, baseline = rate, now, done
                if now >= update or done == size:
                    show(f"{bar(done, size)} {active} 路下载 {done//1048576}/{size//1048576} MiB", done == size)
                    update = now + 1
        finally:
            for task in pending:
                task.cancel()
    if error is None:
        return True
    if isinstance(error, HTTPError):
        if error.code == 429:
            delay = error.headers.get("Retry-After", "")
            time.sleep(min(120, int(delay)) if delay.isdigit() else 5)
    print("分段请求失败或不受支持，改用单路续传。", flush=True)
    return False
