"""Bounded, ordered export jobs. Only the parent updates shared indexes."""
import ctypes
import os
import time
from collections import deque
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, ThreadPoolExecutor, wait


def free_mb():
    if os.name == "nt":
        class Memory(ctypes.Structure):
            _fields_ = [("size", ctypes.c_uint32), ("load", ctypes.c_uint32),
                        ("total", ctypes.c_uint64), ("available", ctypes.c_uint64),
                        ("rest", ctypes.c_uint64 * 5)]
        status = Memory()
        status.size = ctypes.sizeof(status)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return status.available >> 20
    else:
        try:
            return os.sysconf("SC_AVPHYS_PAGES") * os.sysconf("SC_PAGE_SIZE") >> 20
        except (AttributeError, OSError, ValueError):
            pass
    return 0


def workers(mb):
    cpu = getattr(os, "process_cpu_count", os.cpu_count)() or 1
    cap = os.getenv("CYTUS2_EXPORT_WORKERS", "")
    limit = int(cap) if cap in set("12345678") else 8
    return max(1, min(limit, cpu - 1, (free_mb() - 1536) // mb))


def ordered(fn, items, mb, *, processes=False, init=None, args=()):
    """Bound queued data as well as running jobs, even on Python 3.12."""
    limit = workers(mb)
    print(f"== 导出并发上限 {limit}，可用内存 {free_mb()} MiB", flush=True)
    if limit == 1:
        if init:
            init(*args)
        yield from map(fn, items)
        return
    pool = ProcessPoolExecutor if processes else ThreadPoolExecutor
    it = iter(items)
    pending = deque()
    with pool(limit, initializer=init, initargs=args) as executor:
        next_check = 0
        while True:
            if time.monotonic() >= next_check:
                target = min(limit, workers(mb))
                next_check = time.monotonic() + 1
            # Refill slots behind a slow first job without holding an unbounded backlog.
            running = {future for future in pending if not future.done()}
            while len(running) < target and len(pending) < 2 * target:
                try:
                    item = next(it)
                except StopIteration:
                    break
                pending.append(executor.submit(fn, item))
                running.add(pending[-1])
            if not pending:
                return
            if not pending[0].done() and len(pending) < 2 * target:
                wait(running, return_when=FIRST_COMPLETED)
                continue
            yield pending.popleft().result()
