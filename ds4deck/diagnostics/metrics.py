from collections import deque
import math
import statistics
import threading
import time


class PollingStats:
    def __init__(self, window: int = 120):
        self._dts: deque[float] = deque(maxlen=window)
        self._last_t: float | None = None
        self._last_seq: int | None = None
        self._lock = threading.Lock()
        self.drops: int = 0

    def record(self, seq: int | None = None, seq_mod: int = 64) -> None:
        now = time.perf_counter()
        with self._lock:
            if self._last_t is not None:
                dt = now - self._last_t
                if 0.0001 < dt < 0.5:
                    self._dts.append(dt)
            self._last_t = now
            if seq is not None:
                if self._last_seq is not None:
                    delta = (seq - self._last_seq) % seq_mod
                    if delta > 1:
                        self.drops += delta - 1
                self._last_seq = seq

    def snapshot(self) -> tuple[int, float, int]:
        with self._lock:
            dts = list(self._dts)
            drops = self.drops
        if not dts:
            return 0, 0.0, drops
        mean_dt = sum(dts) / len(dts)
        hz = int(round(1.0 / mean_dt)) if mean_dt > 0 else 0
        jitter_ms = round(statistics.pstdev(dts) * 1000.0, 2) if len(dts) > 1 else 0.0
        return hz, jitter_ms, drops


class CircularityTracker:
    def __init__(self, bins: int = 36):
        self._bins = bins
        self._max_r = [0.0] * bins

    def sample(self, x: int, y: int) -> None:
        nx = (x - 128) / 127.0
        ny = (y - 128) / 127.0
        r = math.hypot(nx, ny)
        if r < 0.72:
            return
        angle = math.atan2(ny, nx)
        idx = int(((angle + math.pi) / (2.0 * math.pi)) * self._bins) % self._bins
        if r > self._max_r[idx]:
            self._max_r[idx] = min(r, 1.4)

    def error_pct(self) -> float:
        vals = [r for r in self._max_r if r >= 0.72]
        if len(vals) < 12:
            return 0.0
        rms = math.sqrt(sum((v - 1.0) ** 2 for v in vals) / len(vals))
        return round(rms * 100.0, 1)
