"""Low-frequency console updates for setup and its piped export commands."""
import os
import sys
import time


def bar(done, total):
    fraction = min(1, done / max(total, 1))
    filled = int(fraction * 22)
    percent = int(fraction * 1000) / 10
    return f"[{'#' * filled}{'-' * (22 - filled)}] {percent:5.1f}%"


def show(message, final=False):
    if sys.stdout.isatty():
        print("\r" + message.ljust(76), end="\n" if final else "", flush=True)
    else:
        print(message, flush=True)


def progress(items, label, *, weight=None, total=None):
    """Count finished items, including skips, without buffering the data in each file."""
    if not os.environ.get("CYTUS2_PROGRESS"):
        yield from items
        return
    if total is None:
        if not hasattr(items, "__len__"):
            items = list(items)
        total = len(items)
    if not total:
        return
    total_bytes = sum(map(weight, items)) if weight else 0
    done_bytes = 0
    start = time.monotonic()
    update = start + 1
    show(f"{bar(0, total)} {label} 0/{total}")
    for number, item in enumerate(items, 1):
        yield item
        if weight:
            done_bytes += weight(item)
        now = time.monotonic()
        if now >= update or number == total:
            elapsed = int(now - start)
            status = bar(done_bytes, total_bytes) if total_bytes else bar(number, total)
            size = f" {done_bytes/1048576:.0f}/{total_bytes/1048576:.0f} MiB" if total_bytes else ""
            show(f"{status} {label} {number}/{total}{size}  {elapsed//60:02}:{elapsed%60:02}", number == total)
            update = now + 1
